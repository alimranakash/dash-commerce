import type { SocialPlatform } from "../social-platforms";

/** Tokens, as they are encrypted into `SocialAccount.credentials`. */
export type SocialCredentials = {
  accessToken: string;
  refreshToken?: string | undefined;
};

export type TokenLifetime = {
  /** When the access token stops working. Null: it has no end date. */
  expiresAt: Date | null;
  /** When to renew it even if nothing is posted. Null: nothing to renew. */
  refreshDueAt: Date | null;
};

export type RenewedCredentials = TokenLifetime & { credentials: SocialCredentials };

/** One page, board or profile a sign-in gave us, before the seller has picked it. */
export type ConnectableAccount = TokenLifetime & {
  avatarUrl: string | null;
  connectionKey: string;
  credentials: SocialCredentials;
  externalId: string;
  name: string;
  platform: SocialPlatform;
  username: string | null;
};

export type SocialPostContent = {
  altText: string;
  caption: string;
  /** Public JPEG addresses, already within the platform's shape and size rules. */
  imageUrls: string[];
  /** The product's page on the storefront. */
  link: string;
  title: string;
  /** The finished reel, or null for a post of the photos. */
  video: Buffer | null;
};

/** Where to resume a post the platform is still working on. */
export type PublishState = Record<string, string>;

export type PublishOutcome =
  | { checkAfterMs: number; kind: "processing"; state: PublishState }
  /** Handed to the seller's own app; they finish it there. */
  | { externalId: string; kind: "drafted" }
  | { externalId: string; kind: "published"; permalink: string | null };

/** The app registered with a platform, which is how it knows who is asking. */
export type SocialApp = {
  id: string;
  /** Meta only: the saved configuration of a "Facebook Login for Business" app. */
  loginConfigId: string | null;
  secret: string;
};

export type PublishTarget = {
  /** Null for Telegram, which has no app. */
  app: SocialApp | null;
  credentials: SocialCredentials;
  externalId: string;
  username: string | null;
};

export type SocialPublisher = {
  publish: (target: PublishTarget, content: SocialPostContent) => Promise<PublishOutcome>;
  /** Only for a platform whose `publish` can answer "processing". */
  resume?: (target: PublishTarget, state: PublishState) => Promise<PublishOutcome>;
  /** Only for a platform whose tokens run out. */
  renew?: (credentials: SocialCredentials, app: SocialApp | null) => Promise<RenewedCredentials>;
};

/** An OAuth sign-in, offered once a platform admin has saved the app's keys. */
export type SocialSignIn = {
  authorizeUrl: (input: {
    app: SocialApp;
    platform: SocialPlatform;
    redirectUri: string;
    state: string;
  }) => string;
  /**
   * Whether the platform knows this id and secret. Only where it can be asked
   * without a sign-in; it catches a badly copied secret before the seller is
   * sent away to sign in with it.
   */
  accepts?: (app: SocialApp) => Promise<boolean>;
  /** Turns the code from the callback into the accounts the seller may pick from. */
  exchange: (input: {
    app: SocialApp;
    code: string;
    platform: SocialPlatform;
    redirectUri: string;
  }) => Promise<ConnectableAccount[]>;
  /** Whether the callback's accounts still need choosing, rather than being the one account. */
  picks: boolean;
  /** The permissions the sign-in asks for, which the platform's review has to approve. */
  scopes: (platform: SocialPlatform) => readonly string[];
};

export const DAY_MS = 24 * 60 * 60 * 1000;

export function fromNow(seconds: unknown, now = Date.now()) {
  const value = Number(seconds);

  return Number.isFinite(value) && value > 0 ? new Date(now + value * 1000) : null;
}
