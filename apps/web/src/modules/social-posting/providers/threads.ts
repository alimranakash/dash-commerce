import {
  asRecord,
  asText,
  publishedId,
  requireText,
  SocialApiError,
  socialRequest,
  wait,
  type SocialRequest
} from "./social-http";
import { graphError } from "./meta";
import {
  DAY_MS,
  fromNow,
  type PublishOutcome,
  type PublishState,
  type PublishTarget,
  type SocialPublisher,
  type SocialSignIn
} from "./provider.types";

/**
 * Threads: Meta's, but a separate app id and sign-in from Facebook's.
 *
 * Its tokens last 60 days and can be renewed for another 60 only while still
 * alive, so they are renewed every 30 whether or not anything was posted.
 */

const THREADS = "https://graph.threads.com";
const RENEW_EVERY_MS = 30 * DAY_MS;
const SCOPES = ["threads_basic", "threads_content_publish"] as const;

export const threadsSignIn: SocialSignIn = {
  authorizeUrl({ app, redirectUri, state }) {
    const url = new URL("https://threads.com/oauth/authorize");

    url.searchParams.set("client_id", app.id);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("state", state);

    return url.toString();
  },

  async exchange({ app, code, redirectUri }) {
    const short = await threads({
      form: {
        client_id: app.id,
        client_secret: app.secret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri
      },
      method: "POST",
      url: `${THREADS}/oauth/access_token`
    });
    const long = await threads({
      query: {
        access_token: requireText(short.access_token, "Threads"),
        client_secret: app.secret,
        grant_type: "th_exchange_token"
      },
      url: `${THREADS}/access_token`
    });
    const accessToken = requireText(long.access_token, "Threads");
    // Read here rather than from the token answer, where the id is a JSON
    // number too large to survive parsing.
    const me = await threads({
      query: { access_token: accessToken, fields: "id,username,name,threads_profile_picture_url" },
      url: `${THREADS}/v1.0/me`
    });
    const id = requireText(me.id, "Threads");
    const username = asText(me.username);

    return [
      {
        avatarUrl: asText(me.threads_profile_picture_url),
        connectionKey: id,
        credentials: { accessToken },
        expiresAt: fromNow(long.expires_in),
        externalId: id,
        name: asText(me.name) ?? username ?? "Threads profile",
        platform: "THREADS" as const,
        refreshDueAt: new Date(Date.now() + RENEW_EVERY_MS),
        username
      }
    ];
  },

  picks: false,
  scopes: () => SCOPES
};

export const threadsPublisher: SocialPublisher = {
  async publish(target, content) {
    const { accessToken } = target.credentials;
    const create = async (form: Record<string, string>) =>
      requireText(
        (
          await threads({
            form: { access_token: accessToken, ...form },
            method: "POST",
            url: `${THREADS}/v1.0/${target.externalId}/threads`
          })
        ).id,
        "Threads"
      );
    const [first, ...rest] = content.imageUrls;
    let container: string;

    if (!first) {
      container = await create({
        link_attachment: content.link,
        media_type: "TEXT",
        text: content.caption
      });
    } else if (rest.length === 0) {
      container = await create({
        alt_text: content.altText,
        image_url: first,
        media_type: "IMAGE",
        text: content.caption
      });
    } else {
      const children: string[] = [];

      for (const url of content.imageUrls) {
        children.push(
          await create({
            alt_text: content.altText,
            image_url: url,
            is_carousel_item: "true",
            media_type: "IMAGE"
          })
        );
      }

      // A carousel cannot be made from children still being fetched.
      for (const child of children) {
        await isReady(child, accessToken);
      }

      container = await create({
        children: children.join(","),
        media_type: "CAROUSEL",
        text: content.caption
      });
    }

    return threadsPublisher.resume!(target, { container });
  },

  async resume(target: PublishTarget, state: PublishState): Promise<PublishOutcome> {
    const { accessToken } = target.credentials;
    const container = requireText(state.container, "Threads");

    if (!(await isReady(container, accessToken))) {
      return { checkAfterMs: 60_000, kind: "processing", state: { container } };
    }

    const post = await threads({
      form: { access_token: accessToken, creation_id: container },
      method: "POST",
      publishes: true,
      url: `${THREADS}/v1.0/${target.externalId}/threads_publish`
    });
    const externalId = publishedId(post.id);
    let permalink: string | null = null;

    try {
      permalink = externalId
        ? asText(
            (
              await threads({
                query: { access_token: accessToken, fields: "permalink" },
                url: `${THREADS}/v1.0/${externalId}`
              })
            ).permalink
          )
        : null;
    } catch {
      // The post is live; only its address is missing.
    }

    return { externalId, kind: "published", permalink };
  },

  async renew(credentials) {
    const token = await threads({
      query: { access_token: credentials.accessToken, grant_type: "th_refresh_token" },
      url: `${THREADS}/refresh_access_token`
    });

    return {
      credentials: { accessToken: requireText(token.access_token, "Threads") },
      expiresAt: fromNow(token.expires_in),
      refreshDueAt: new Date(Date.now() + RENEW_EVERY_MS)
    };
  }
};

/** Whether a container can be published yet, after giving it a few seconds. */
async function isReady(container: string, accessToken: string) {
  for (let check = 0; check < 4; check += 1) {
    const { status } = await threads({
      query: { access_token: accessToken, fields: "status,error_message" },
      url: `${THREADS}/v1.0/${container}`
    });

    if (status === "FINISHED" || status === "PUBLISHED") {
      return true;
    }

    if (status === "ERROR" || status === "EXPIRED") {
      throw new SocialApiError(
        "permanent",
        "Threads could not use the product's photos. Try a different photo."
      );
    }

    await wait(2500);
  }

  return false;
}

async function threads(request: Omit<SocialRequest, "platform">) {
  const { body, ok } = await socialRequest({ ...request, platform: "Threads" });
  const error = asRecord(body.error);

  if (!ok || error) {
    throw graphError("Threads", error ?? {}, request.publishes === true);
  }

  return body;
}
