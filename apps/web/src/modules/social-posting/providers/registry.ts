import type { SocialOAuthProvider, SocialPlatform } from "../social-platforms";
import { facebookPublisher, instagramPublisher, metaSignIn } from "./meta";
import { pinterestPublisher, pinterestSignIn } from "./pinterest";
import type { SocialPublisher, SocialSignIn } from "./provider.types";
import { telegramPublisher } from "./telegram";
import { threadsPublisher, threadsSignIn } from "./threads";
import { tiktokPublisher, tiktokSignIn } from "./tiktok";

/**
 * Every platform's half of the work, in one place. A new one is a file beside
 * these, a line in each map, and an entry in `social-platforms.ts`.
 */

export const SOCIAL_PUBLISHERS: Record<SocialPlatform, SocialPublisher> = {
  FACEBOOK: facebookPublisher,
  INSTAGRAM: instagramPublisher,
  PINTEREST: pinterestPublisher,
  TELEGRAM: telegramPublisher,
  THREADS: threadsPublisher,
  TIKTOK: tiktokPublisher
};

export const SOCIAL_SIGN_INS: Record<SocialOAuthProvider, SocialSignIn> = {
  meta: metaSignIn,
  pinterest: pinterestSignIn,
  threads: threadsSignIn,
  tiktok: tiktokSignIn
};
