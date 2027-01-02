/**
 * The social platforms a product can be posted to, and what each one accepts.
 *
 * Pure and free of imports, because the settings page, the caption builder, the
 * publishers and `verify-social-posting` all read it. The limits are the
 * platforms' own published ones; a caption over one is refused outright, so
 * `buildCaption` cuts to these before anything is sent.
 */

export const SOCIAL_PLATFORMS = [
  "FACEBOOK",
  "INSTAGRAM",
  "TIKTOK",
  "THREADS",
  "PINTEREST",
  "TELEGRAM"
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

/** Who runs the sign-in. Meta's is for both Facebook Pages and Instagram. */
export const SOCIAL_OAUTH_PROVIDERS = ["meta", "tiktok", "threads", "pinterest"] as const;

export type SocialOAuthProvider = (typeof SOCIAL_OAUTH_PROVIDERS)[number];

export type SocialPlatformDefinition = {
  /** The longest caption accepted, measured by `measureCaption`. */
  captionLimit: number;
  /** What the seller picks: "Page", "board". */
  accountNoun: string;
  color: string;
  label: string;
  /** False where the platform has a link field of its own. */
  linkInCaption: boolean;
  maxHashtags: number;
  maxImages: number;
  /** Instagram, TikTok and Pinterest have no such thing as a text post. */
  needsImage: boolean;
  /** One line under the platform's name on the settings page. */
  note: string;
  /** Null for Telegram, which is connected with a bot token instead. */
  provider: SocialOAuthProvider | null;
  /** The letter on its badge. */
  short: string;
};

/** What a product becomes: a post of its photos, or a short video made from them. */
export type SocialPostFormat = "PHOTOS" | "REEL";

/** The seller's choice for the platforms that take both. */
export const POST_AS_OPTIONS = ["BOTH", "PHOTOS", "REEL"] as const;

export type PostAs = (typeof POST_AS_OPTIONS)[number];

/** Where a reel can be posted by software with sound in it. Everywhere else gets the photos. */
export const REEL_PLATFORMS: readonly SocialPlatform[] = ["FACEBOOK", "INSTAGRAM"];

export function formatsOf(postAs: PostAs): SocialPostFormat[] {
  return postAs === "BOTH" ? ["PHOTOS", "REEL"] : [postAs];
}

export function formatsFor(
  platform: SocialPlatform,
  wanted: readonly SocialPostFormat[]
): SocialPostFormat[] {
  return REEL_PLATFORMS.includes(platform) ? [...new Set(wanted)] : ["PHOTOS"];
}

export const SOCIAL_PLATFORM_DEFINITIONS: Record<SocialPlatform, SocialPlatformDefinition> = {
  FACEBOOK: {
    accountNoun: "Page",
    captionLimit: 5000,
    color: "#1877f2",
    label: "Facebook",
    linkInCaption: true,
    maxHashtags: 100,
    maxImages: 4,
    needsImage: false,
    note: "Posts to Facebook Pages you manage. Facebook does not allow apps to post to personal profiles.",
    provider: "meta",
    short: "f"
  },
  INSTAGRAM: {
    accountNoun: "account",
    captionLimit: 2200,
    color: "#d62976",
    label: "Instagram",
    linkInCaption: true,
    maxHashtags: 30,
    maxImages: 4,
    needsImage: true,
    note: "Needs a Business or Creator account linked to one of your Facebook Pages.",
    provider: "meta",
    short: "IG"
  },
  PINTEREST: {
    accountNoun: "board",
    captionLimit: 800,
    color: "#bd081c",
    label: "Pinterest",
    linkInCaption: false,
    maxHashtags: 20,
    maxImages: 4,
    needsImage: true,
    note: "Pins the product to a board, linked to its page in your store.",
    provider: "pinterest",
    short: "P"
  },
  TELEGRAM: {
    accountNoun: "channel",
    // The caption under a photo; a text-only message could be longer.
    captionLimit: 1024,
    color: "#229ed9",
    label: "Telegram",
    linkInCaption: true,
    maxHashtags: 100,
    maxImages: 4,
    needsImage: false,
    note: "Posts to your channel or group through your own bot.",
    provider: null,
    short: "T"
  },
  THREADS: {
    accountNoun: "profile",
    captionLimit: 500,
    color: "#3b3b3f",
    label: "Threads",
    linkInCaption: true,
    maxHashtags: 100,
    maxImages: 4,
    needsImage: false,
    note: "Posts to your Threads profile. Short: 500 characters.",
    provider: "threads",
    short: "@"
  },
  TIKTOK: {
    accountNoun: "account",
    captionLimit: 4000,
    color: "#fe2c55",
    label: "TikTok",
    linkInCaption: true,
    maxHashtags: 100,
    maxImages: 4,
    needsImage: true,
    note: "Arrives in your TikTok inbox as a ready draft. You tap Post there, because TikTok requires you to choose who can see it.",
    provider: "tiktok",
    short: "TT"
  }
};

export function isSocialPlatform(value: string): value is SocialPlatform {
  return (SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

export function platformsOfProvider(provider: SocialOAuthProvider): SocialPlatform[] {
  return SOCIAL_PLATFORMS.filter(
    (platform) => SOCIAL_PLATFORM_DEFINITIONS[platform].provider === provider
  );
}

export function isSocialOAuthProvider(value: string): value is SocialOAuthProvider {
  return (SOCIAL_OAUTH_PROVIDERS as readonly string[]).includes(value);
}

export type SocialPostStatus =
  | "CANCELLED"
  | "DRAFTED"
  | "FAILED"
  | "PROCESSING"
  | "PUBLISHED"
  | "PUBLISHING"
  | "QUEUED";

/** Not finished: a second share of the same product to the same account waits for it. */
export const UNFINISHED_POST_STATUSES = ["QUEUED", "PUBLISHING", "PROCESSING"] as const;
