import { clip } from "../social-caption";
import {
  asRecord,
  asText,
  requireText,
  SocialApiError,
  socialRequest,
  wait,
  type SocialRequest
} from "./social-http";
import {
  DAY_MS,
  fromNow,
  type PublishOutcome,
  type PublishState,
  type PublishTarget,
  type RenewedCredentials,
  type SocialApp,
  type SocialCredentials,
  type SocialPublisher,
  type SocialSignIn
} from "./provider.types";

/**
 * TikTok, as a draft in the seller's own inbox, never as a public post.
 *
 * TikTok's sharing guidelines require the person posting to choose who can see
 * each post, with no default chosen for them, before an app may publish it.
 * Posting a product the moment it is created cannot meet that. Its other mode,
 * `MEDIA_UPLOAD`, is made for it: the photos and caption land in the seller's
 * TikTok inbox and they tap Post there.
 *
 * TikTok downloads the photos itself, and only from a domain the operator has
 * verified in the TikTok app's settings.
 */

const TIKTOK = "https://open.tiktokapis.com/v2";
/** Access tokens last hours, refresh tokens months. */
const RENEW_EVERY_MS = 30 * DAY_MS;
const SCOPES = ["user.info.basic", "video.upload"] as const;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export const tiktokSignIn: SocialSignIn = {
  authorizeUrl({ app, redirectUri, state }) {
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");

    url.searchParams.set("client_key", app.id);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("state", state);

    return url.toString();
  },

  async exchange({ app, code, redirectUri }) {
    const { openId, renewed } = await requestToken(app, {
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri
    });
    const info = await tiktok({
      headers: { Authorization: `Bearer ${renewed.credentials.accessToken}` },
      query: { fields: "open_id,avatar_url,display_name" },
      url: `${TIKTOK}/user/info/`
    });
    const user = asRecord(info.user) ?? {};
    const externalId = asText(user.open_id) ?? openId;

    return [
      {
        ...renewed,
        avatarUrl: asText(user.avatar_url),
        connectionKey: externalId,
        externalId,
        name: asText(user.display_name) ?? "TikTok account",
        platform: "TIKTOK" as const,
        username: null
      }
    ];
  },

  picks: false,
  scopes: () => SCOPES
};

export const tiktokPublisher: SocialPublisher = {
  async publish(target, content) {
    if (content.imageUrls.length === 0) {
      throw new SocialApiError("permanent", "TikTok needs a photo. Add one to the product first.");
    }

    const data = await tiktok({
      headers: { Authorization: `Bearer ${target.credentials.accessToken}` },
      json: {
        media_type: "PHOTO",
        post_info: { description: content.caption, title: clip(content.title, 90) },
        post_mode: "MEDIA_UPLOAD",
        source_info: {
          photo_cover_index: 0,
          photo_images: content.imageUrls,
          source: "PULL_FROM_URL"
        }
      },
      method: "POST",
      publishes: true,
      url: `${TIKTOK}/post/publish/content/init/`
    });
    const publishId = asText(data.publish_id);

    if (!publishId) {
      return { externalId: "", kind: "drafted" };
    }

    await wait(3000);

    return tiktokPublisher.resume!(target, { publishId });
  },

  async resume(target: PublishTarget, state: PublishState): Promise<PublishOutcome> {
    const publishId = requireText(state.publishId, "TikTok");
    const data = await tiktok({
      headers: { Authorization: `Bearer ${target.credentials.accessToken}` },
      json: { publish_id: publishId },
      method: "POST",
      url: `${TIKTOK}/post/publish/status/fetch/`
    });

    if (data.status === "SEND_TO_USER_INBOX") {
      return { externalId: publishId, kind: "drafted" };
    }

    if (data.status === "PUBLISH_COMPLETE") {
      return { externalId: publishId, kind: "published", permalink: null };
    }

    if (data.status === "FAILED") {
      throw failedUpload(asText(data.fail_reason));
    }

    return { checkAfterMs: 60_000, kind: "processing", state: { publishId } };
  },

  async renew(credentials: SocialCredentials, app: SocialApp | null) {
    if (!credentials.refreshToken) {
      throw new SocialApiError("auth", "TikTok signed us out. Reconnect the account.");
    }

    // Renewing replaces the refresh token too, so the caller must save both.
    return (
      await requestToken(app, {
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken
      })
    ).renewed;
  }
};

async function requestToken(
  app: SocialApp | null,
  form: Record<string, string>
): Promise<{ openId: string; renewed: RenewedCredentials }> {
  const { body, ok } = await socialRequest({
    form: {
      client_key: app?.id ?? "",
      client_secret: app?.secret ?? "",
      ...form
    },
    method: "POST",
    platform: "TikTok",
    url: `${TIKTOK}/oauth/token/`
  });

  if (!ok || asText(body.error)) {
    throw new SocialApiError("auth", "TikTok signed us out. Reconnect the account.");
  }

  return {
    openId: requireText(body.open_id, "TikTok"),
    renewed: {
      credentials: {
        accessToken: requireText(body.access_token, "TikTok"),
        refreshToken: requireText(body.refresh_token, "TikTok")
      },
      expiresAt: fromNow(body.expires_in),
      refreshDueAt: new Date(Date.now() + RENEW_EVERY_MS)
    }
  };
}

/** TikTok answers some refusals with HTTP 200, so `error.code` decides, never the status. */
async function tiktok(request: Omit<SocialRequest, "platform">) {
  const { body } = await socialRequest({ ...request, platform: "TikTok" });
  const error = asRecord(body.error);
  const code = asText(error?.code);

  if (code !== "ok") {
    throw tiktokError(code, asText(error?.message));
  }

  return asRecord(body.data) ?? {};
}

export function tiktokError(code: string | null, message: string | null) {
  switch (code) {
    case "access_token_invalid":
    case "scope_not_authorized":
      return new SocialApiError("auth", "TikTok signed us out. Reconnect the account.");
    case "rate_limit_exceeded":
      return new SocialApiError("retry", "TikTok asked us to slow down.", 10 * 60 * 1000);
    case "spam_risk_too_many_pending_share":
      return new SocialApiError(
        "retry",
        "Your TikTok inbox already holds 5 drafts from today. Post or delete some of them.",
        SIX_HOURS_MS
      );
    case "reached_active_user_cap":
    case "spam_risk_too_many_posts":
      return new SocialApiError("retry", "TikTok's daily limit was reached.", SIX_HOURS_MS);
    case "url_ownership_unverified":
      return new SocialApiError(
        "permanent",
        "TikTok has not verified the address our photos are on. Please tell StoreIM support."
      );
    case "app_version_check_failed":
      return new SocialApiError("permanent", "Update the TikTok app on your phone, then retry.");
    default:
      return new SocialApiError(
        "permanent",
        message ? `TikTok: ${message}` : "TikTok refused the post."
      );
  }
}

function failedUpload(reason: string | null) {
  switch (reason) {
    case "auth_removed":
      return new SocialApiError("auth", "TikTok signed us out. Reconnect the account.");
    case "file_format_check_failed":
    case "picture_size_check_failed":
      return new SocialApiError("permanent", "TikTok could not use the product's photos.");
    case "internal":
    case "photo_pull_failed":
      return new SocialApiError("retry", "TikTok could not download the product's photos.");
    case "spam_risk_too_many_posts":
      return new SocialApiError("retry", "TikTok's daily limit was reached.", SIX_HOURS_MS);
    default:
      return new SocialApiError(
        "permanent",
        `TikTok refused the post${reason ? ` (${reason.replace(/_/g, " ")})` : ""}.`
      );
  }
}
