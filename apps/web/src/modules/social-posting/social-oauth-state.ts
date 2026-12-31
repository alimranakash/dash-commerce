import { createHmac, randomBytes } from "node:crypto";
import { safeEquals } from "../../lib/secret-box";
import {
  isSocialOAuthProvider,
  type SocialOAuthProvider,
  type SocialPlatform
} from "./social-platforms";

/**
 * Ties a platform's callback to the sign-in that asked for it.
 *
 * The signed cookie holds who started it, for which store and platform, and a
 * random value that also travels through the platform as `state`. A callback
 * counts only when both come back together, in the same browser, so nobody can
 * send a seller a link that connects someone else's page to their shop.
 */

export const SOCIAL_OAUTH_COOKIE = "dash_social_oauth";
/** As long as the Google sign-in's, for the same phones and the same SMS codes. */
export const SOCIAL_OAUTH_MAX_AGE = 60 * 60;

export type SocialOAuthState = {
  expiresAt: number;
  nonce: string;
  /** Which of the provider's platforms: a Meta sign-in is for Facebook or for Instagram. */
  platform: SocialPlatform;
  provider: SocialOAuthProvider;
  storeId: string;
  userId: string;
};

export function createOAuthState(
  input: Pick<SocialOAuthState, "platform" | "provider" | "storeId" | "userId">,
  now = Date.now()
) {
  const state: SocialOAuthState = {
    ...input,
    expiresAt: now + SOCIAL_OAUTH_MAX_AGE * 1000,
    nonce: randomBytes(24).toString("base64url")
  };
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");

  return { cookie: `${payload}.${sign(payload)}`, nonce: state.nonce };
}

export function readOAuthState(
  cookie: string | undefined,
  returned: string | null,
  provider: SocialOAuthProvider,
  now = Date.now()
): SocialOAuthState | null {
  const [payload, signature] = cookie?.split(".") ?? [];

  if (!payload || !signature || !returned || !safeEquals(signature, sign(payload))) {
    return null;
  }

  try {
    const state = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as SocialOAuthState;

    return isSocialOAuthProvider(state.provider) &&
      state.provider === provider &&
      safeEquals(state.nonce, returned) &&
      state.expiresAt > now
      ? state
      : null;
  } catch {
    return null;
  }
}

function sign(payload: string) {
  const secret = process.env.NEXTAUTH_SECRET;

  if (!secret) {
    throw new Error("NEXTAUTH_SECRET is not set.");
  }

  return createHmac("sha256", secret).update(`social-oauth:${payload}`).digest("base64url");
}

export function socialAppOrigin() {
  return (process.env.NEXTAUTH_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** Registered word for word in each platform's app, so it carries no query. */
export function socialRedirectUri(provider: SocialOAuthProvider) {
  return `${socialAppOrigin()}/api/social/callback/${provider}`;
}
