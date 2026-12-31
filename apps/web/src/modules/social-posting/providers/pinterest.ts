import { clip } from "../social-caption";
import {
  asRecord,
  asRecords,
  asText,
  publishedId,
  requireText,
  SocialApiError,
  socialRequest,
  type SocialRequest
} from "./social-http";
import {
  DAY_MS,
  fromNow,
  type ConnectableAccount,
  type RenewedCredentials,
  type SocialApp,
  type SocialPublisher,
  type SocialSignIn
} from "./provider.types";

/**
 * Pinterest: each board the seller picks is an account of its own.
 *
 * All of one user's boards share one sign-in, which is what `connectionKey` is
 * for: a token renewed for one board is saved to every one of them. Access
 * tokens last 30 days and refresh tokens 60, so both are renewed every 20.
 */

const PINTEREST = "https://api.pinterest.com/v5";
const RENEW_EVERY_MS = 20 * DAY_MS;
const SCOPES = [
  "boards:read",
  "boards:write",
  "pins:read",
  "pins:write",
  "user_accounts:read"
] as const;

export const pinterestSignIn: SocialSignIn = {
  authorizeUrl({ app, redirectUri, state }) {
    const url = new URL("https://www.pinterest.com/oauth/");

    url.searchParams.set("client_id", app.id);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("state", state);

    return url.toString();
  },

  async exchange({ app, code, redirectUri }) {
    const token = await requestToken(app, {
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri
    });
    const headers = { Authorization: `Bearer ${token.credentials.accessToken}` };
    const user = await pinterest({ headers, url: `${PINTEREST}/user_account` });
    const username = requireText(user.username, "Pinterest");
    const accounts: ConnectableAccount[] = [];
    let bookmark: string | undefined;

    for (let page = 0; page < 10; page += 1) {
      const boards = await pinterest({
        headers,
        // Public boards only: a pin on a secret one is seen by nobody.
        query: { bookmark, page_size: "100", privacy: "PUBLIC" },
        url: `${PINTEREST}/boards`
      });

      for (const board of asRecords(boards.items)) {
        const id = asText(board.id);

        if (id) {
          accounts.push({
            ...token,
            avatarUrl: asText(user.profile_image),
            connectionKey: username,
            externalId: id,
            name: asText(board.name) ?? "Board",
            platform: "PINTEREST",
            username
          });
        }
      }

      bookmark = asText(boards.bookmark) ?? undefined;

      if (!bookmark) {
        break;
      }
    }

    return accounts;
  },

  picks: true,
  scopes: () => SCOPES
};

export const pinterestPublisher: SocialPublisher = {
  async publish(target, content) {
    const [first, ...rest] = content.imageUrls;

    if (!first) {
      throw new SocialApiError(
        "permanent",
        "Pinterest needs a photo. Add one to the product first."
      );
    }

    const pin = await pinterest({
      headers: { Authorization: `Bearer ${target.credentials.accessToken}` },
      json: {
        alt_text: clip(content.altText, 500),
        board_id: target.externalId,
        description: content.caption,
        link: content.link,
        media_source:
          rest.length === 0
            ? { source_type: "image_url", url: first }
            : {
                items: content.imageUrls.slice(0, 5).map((url) => ({ url })),
                source_type: "multiple_image_urls"
              },
        title: clip(content.title, 100)
      },
      method: "POST",
      publishes: true,
      url: `${PINTEREST}/pins`
    });
    const externalId = publishedId(pin.id);

    return {
      externalId,
      kind: "published",
      permalink: externalId ? `https://www.pinterest.com/pin/${externalId}/` : null
    };
  },

  async renew(credentials, app) {
    if (!credentials.refreshToken) {
      throw new SocialApiError("auth", "Pinterest signed us out. Reconnect the account.");
    }

    const renewed = await requestToken(app, {
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken
    });

    return {
      ...renewed,
      credentials: {
        ...renewed.credentials,
        refreshToken: renewed.credentials.refreshToken ?? credentials.refreshToken
      }
    };
  }
};

async function requestToken(
  app: SocialApp | null,
  form: Record<string, string>
): Promise<RenewedCredentials> {
  const basic = Buffer.from(`${app?.id ?? ""}:${app?.secret ?? ""}`).toString("base64");
  const { body, ok } = await socialRequest({
    form,
    headers: { Authorization: `Basic ${basic}` },
    method: "POST",
    platform: "Pinterest",
    url: `${PINTEREST}/oauth/token`
  });

  if (!ok) {
    throw new SocialApiError("auth", "Pinterest signed us out. Reconnect the account.");
  }

  return {
    credentials: {
      accessToken: requireText(body.access_token, "Pinterest"),
      refreshToken: asText(body.refresh_token) ?? undefined
    },
    expiresAt: fromNow(body.expires_in),
    refreshDueAt: new Date(Date.now() + RENEW_EVERY_MS)
  };
}

async function pinterest(request: Omit<SocialRequest, "platform">) {
  const { body, ok, status } = await socialRequest({ ...request, platform: "Pinterest" });

  if (ok) {
    return body;
  }

  if (status === 401 || status === 403) {
    throw new SocialApiError(
      "auth",
      "Pinterest says we do not have permission to post here. Reconnect the account."
    );
  }

  if (status === 429) {
    throw new SocialApiError("retry", "Pinterest asked us to slow down.", 10 * 60 * 1000);
  }

  const message = asText(body.message) ?? asText(asRecord(body.error)?.message);

  throw new SocialApiError(
    "permanent",
    message ? `Pinterest: ${message}` : "Pinterest refused the post."
  );
}
