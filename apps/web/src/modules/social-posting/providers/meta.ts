import { createHmac } from "node:crypto";
import type { SocialPlatform } from "../social-platforms";
import {
  asRecord,
  asRecords,
  asText,
  publishedId,
  requireText,
  SocialApiError,
  socialRequest,
  wait,
  type SocialRequest
} from "./social-http";
import {
  type ConnectableAccount,
  type PublishOutcome,
  type PublishState,
  type PublishTarget,
  type SocialApp,
  type SocialPublisher,
  type SocialSignIn
} from "./provider.types";

/**
 * Facebook Pages and Instagram, through one Meta app and a sign-in for each.
 *
 * Both post with the Page's own token. One made from a long-lived user token has
 * no end date, so there is nothing to renew: it stops working only when the
 * seller changes their password or removes the app, and that reaches us as error
 * 190, which asks them to reconnect.
 */

const GRAPH_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

/**
 * Asked for one platform at a time, because an app whose owner only added
 * Facebook to it is refused outright for naming an Instagram permission.
 *
 * `business_management` is only here for `/me/accounts`, which otherwise leaves
 * out every Page that belongs to a business portfolio.
 */
const PAGE_SCOPES = ["pages_show_list", "pages_read_engagement", "business_management"] as const;
const FACEBOOK_SCOPES = [...PAGE_SCOPES, "pages_manage_posts"] as const;
const INSTAGRAM_SCOPES = [...PAGE_SCOPES, "instagram_basic", "instagram_content_publish"] as const;

const HOUR_MS = 60 * 60 * 1000;

export const metaSignIn: SocialSignIn = {
  authorizeUrl({ app, platform, redirectUri, state }) {
    const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);

    url.searchParams.set("client_id", app.id);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);

    // "Facebook Login for Business" names its permissions in a saved
    // configuration, and its id replaces the scope list.
    if (app.loginConfigId) {
      url.searchParams.set("config_id", app.loginConfigId);
    } else {
      url.searchParams.set("scope", metaScopes(platform).join(","));
      // Asks again for anything unticked last time; without it a seller who
      // skipped one permission could never grant it.
      url.searchParams.set("auth_type", "rerequest");
    }

    return url.toString();
  },

  async exchange({ app, code, platform, redirectUri }) {
    const short = await graph("Facebook", {
      query: {
        client_id: app.id,
        client_secret: app.secret,
        code,
        redirect_uri: redirectUri
      },
      url: `${GRAPH}/oauth/access_token`
    });
    const long = await graph("Facebook", {
      query: {
        client_id: app.id,
        client_secret: app.secret,
        fb_exchange_token: requireText(short.access_token, "Facebook"),
        grant_type: "fb_exchange_token"
      },
      url: `${GRAPH}/oauth/access_token`
    });
    const userToken = requireText(long.access_token, "Facebook");
    const accounts: ConnectableAccount[] = [];
    let after: string | undefined;

    // Paged by cursor rather than by following `next`, which carries the token.
    for (let page = 0; page < 10; page += 1) {
      const result = await graph("Facebook", {
        query: {
          ...signed(app, userToken),
          after,
          fields:
            platform === "INSTAGRAM"
              ? "id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}"
              : "id,name,access_token,picture{url}",
          limit: "50"
        },
        url: `${GRAPH}/me/accounts`
      });

      accounts.push(
        ...asRecords(result.data)
          .map(platform === "INSTAGRAM" ? instagramFromPage : facebookFromPage)
          .filter((account) => account !== null)
      );

      const paging = asRecord(result.paging);

      after = paging?.next ? (asText(asRecord(paging.cursors)?.after) ?? undefined) : undefined;

      if (!after) {
        break;
      }
    }

    return accounts;
  },

  async accepts(app) {
    try {
      const { ok } = await socialRequest({
        platform: "Facebook",
        query: {
          client_id: app.id,
          client_secret: app.secret,
          grant_type: "client_credentials"
        },
        url: `${GRAPH}/oauth/access_token`
      });

      return ok;
    } catch {
      // Facebook is unreachable, which says nothing about the keys.
      return true;
    }
  },

  picks: true,
  scopes: metaScopes
};

function metaScopes(platform: SocialPlatform) {
  return platform === "INSTAGRAM" ? INSTAGRAM_SCOPES : FACEBOOK_SCOPES;
}

/** A Page the seller manages. */
function facebookFromPage(page: Record<string, unknown>): ConnectableAccount | null {
  const shared = pageAccess(page);

  return (
    shared && {
      ...shared,
      avatarUrl: asText(asRecord(asRecord(page.picture)?.data)?.url),
      externalId: shared.connectionKey,
      name: asText(page.name) ?? "Facebook Page",
      platform: "FACEBOOK",
      username: null
    }
  );
}

/** The Instagram account linked to a Page, which posts with that Page's token. */
function instagramFromPage(page: Record<string, unknown>): ConnectableAccount | null {
  const shared = pageAccess(page);
  const instagram = asRecord(page.instagram_business_account);
  const externalId = asText(instagram?.id);

  if (!shared || !instagram || !externalId) {
    return null;
  }

  const username = asText(instagram.username);

  return {
    ...shared,
    avatarUrl: asText(instagram.profile_picture_url),
    externalId,
    name: asText(instagram.name) ?? username ?? asText(page.name) ?? "Instagram account",
    platform: "INSTAGRAM",
    username
  };
}

function pageAccess(page: Record<string, unknown>) {
  const connectionKey = asText(page.id);
  const accessToken = asText(page.access_token);

  return connectionKey && accessToken
    ? { connectionKey, credentials: { accessToken }, expiresAt: null, refreshDueAt: null }
    : null;
}

export const facebookPublisher: SocialPublisher = {
  async publish(target, content) {
    const { accessToken } = target.credentials;
    const photoIds: string[] = [];

    // Uploaded unpublished first, then named by one feed post. Only that last
    // request shows anything to anyone, so a failure before it is safe to retry.
    for (const url of content.imageUrls) {
      const photo = await graph("Facebook", {
        form: { ...signed(target.app, accessToken), published: "false", url },
        method: "POST",
        url: `${GRAPH}/${target.externalId}/photos`
      });

      photoIds.push(requireText(photo.id, "Facebook"));
    }

    const attached = Object.fromEntries(
      photoIds.map((id, index) => [`attached_media[${index}]`, JSON.stringify({ media_fbid: id })])
    );
    const post = await graph("Facebook", {
      form: {
        ...signed(target.app, accessToken),
        ...attached,
        message: content.caption,
        // With photos the link lives in the caption; without, it makes the preview.
        ...(photoIds.length === 0 ? { link: content.link } : {})
      },
      method: "POST",
      publishes: true,
      url: `${GRAPH}/${target.externalId}/feed`
    });
    const externalId = publishedId(post.id);

    return {
      externalId,
      kind: "published",
      permalink: externalId ? `https://www.facebook.com/${externalId}` : null
    };
  }
};

export const instagramPublisher: SocialPublisher = {
  async publish(target, content) {
    const { accessToken } = target.credentials;
    const create = async (form: Record<string, string>) =>
      requireText(
        (
          await graph("Instagram", {
            form: { ...signed(target.app, accessToken), ...form },
            method: "POST",
            url: `${GRAPH}/${target.externalId}/media`
          })
        ).id,
        "Instagram"
      );
    const [first, ...rest] = content.imageUrls;

    if (!first) {
      throw new SocialApiError(
        "permanent",
        "Instagram needs a photo. Add one to the product first."
      );
    }

    if (rest.length === 0) {
      return instagramPublisher.resume!(target, {
        container: await create({
          alt_text: content.altText,
          caption: content.caption,
          image_url: first
        })
      });
    }

    const children: string[] = [];

    for (const url of content.imageUrls) {
      children.push(
        await create({ alt_text: content.altText, image_url: url, is_carousel_item: "true" })
      );
    }

    return instagramPublisher.resume!(target, {
      container: await create({
        caption: content.caption,
        children: children.join(","),
        media_type: "CAROUSEL"
      })
    });
  },

  /** Publishes the container once Instagram has finished fetching its photos. */
  async resume(target: PublishTarget, state: PublishState): Promise<PublishOutcome> {
    const { accessToken } = target.credentials;
    const container = requireText(state.container, "Instagram");

    for (let check = 0; ; check += 1) {
      const status = await graph("Instagram", {
        query: { ...signed(target.app, accessToken), fields: "status_code" },
        url: `${GRAPH}/${container}`
      });

      if (status.status_code === "FINISHED") {
        break;
      }

      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") {
        throw new SocialApiError(
          "permanent",
          "Instagram could not use the product's photos. Try a different photo."
        );
      }

      if (check === 3) {
        return { checkAfterMs: 60_000, kind: "processing", state: { container } };
      }

      await wait(2500);
    }

    const media = await graph("Instagram", {
      form: { ...signed(target.app, accessToken), creation_id: container },
      method: "POST",
      publishes: true,
      url: `${GRAPH}/${target.externalId}/media_publish`
    });
    const externalId = publishedId(media.id);

    return {
      externalId,
      kind: "published",
      permalink: externalId ? await permalinkOf(externalId, target) : null
    };
  }
};

/** Nice to have, and the post is already live: a failure here is not a failure. */
async function permalinkOf(mediaId: string, target: PublishTarget) {
  try {
    const media = await graph("Instagram", {
      query: { ...signed(target.app, target.credentials.accessToken), fields: "permalink" },
      url: `${GRAPH}/${mediaId}`
    });

    return asText(media.permalink);
  } catch {
    return null;
  }
}

async function graph(platform: string, request: Omit<SocialRequest, "platform">) {
  const { body, ok } = await socialRequest({ ...request, platform });
  const error = asRecord(body.error);

  if (!ok || error) {
    throw graphError(platform, error ?? {}, request.publishes === true);
  }

  return body;
}

/** Shared with Threads, whose errors have the same shape and codes. */
export function graphError(platform: string, error: Record<string, unknown>, publishes: boolean) {
  const code = Number(error.code);
  const said = asText(error.error_user_msg) ?? asText(error.message);

  if (code === 190 || code === 102) {
    return new SocialApiError("auth", `${platform} signed us out. Reconnect the account.`);
  }

  if (code === 3 || code === 10 || code === 492 || (code >= 200 && code <= 299)) {
    return new SocialApiError(
      "auth",
      `${platform} says we do not have permission to post here. Reconnect and allow everything it asks for.`
    );
  }

  // Throttled, or Instagram's daily post limit (code 9). Refused before
  // posting, so waiting is safe even for the request that publishes.
  if ([4, 9, 17, 32, 341, 613].includes(code)) {
    return new SocialApiError("retry", `${platform}'s posting limit was reached.`, HOUR_MS);
  }

  // Instagram: the photos are not ready yet.
  if (code === 9007) {
    return new SocialApiError("retry", `${platform} was still preparing the photos.`);
  }

  if (code === 1 || code === 2 || error.is_transient === true) {
    return new SocialApiError(
      publishes ? "ambiguous" : "retry",
      publishes
        ? `${platform} had a problem while posting, so this may already be posted. Check there before trying again.`
        : `${platform} is having problems right now.`
    );
  }

  return new SocialApiError(
    "permanent",
    said ? `${platform}: ${said}` : `${platform} refused the post.`
  );
}

/** Proves to Meta that the token is used by our server and was not lifted from it. */
function signed(app: SocialApp | null, accessToken: string) {
  return {
    access_token: accessToken,
    appsecret_proof: createHmac("sha256", app?.secret ?? "")
      .update(accessToken)
      .digest("hex")
  };
}
