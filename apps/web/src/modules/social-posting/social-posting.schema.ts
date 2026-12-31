import { z } from "zod";
import {
  CAPTION_TEMPLATE_LIMIT,
  countHashtags,
  DEFAULT_CAPTION_TEMPLATE,
  normalizeHashtags
} from "./social-caption";

export const POST_DELAY_OPTIONS = [0, 10, 30, 60, 180] as const;

/** Instagram's own ceiling, so one set of hashtags works everywhere. */
const MAX_HASHTAGS = 30;

export const socialPostingSettingsSchema = z.object({
  captionTemplate: z
    .string()
    .trim()
    .min(1, "Write a caption, or pick one of the ready ones.")
    .max(CAPTION_TEMPLATE_LIMIT, `Keep the caption under ${CAPTION_TEMPLATE_LIMIT} characters.`),
  delayMinutes: z.coerce
    .number()
    .refine((value) => (POST_DELAY_OPTIONS as readonly number[]).includes(value), {
      message: "Choose one of the listed waiting times."
    }),
  enabled: z.boolean(),
  hashtags: z
    .string()
    .max(600, "Keep the hashtags under 600 characters.")
    .transform(normalizeHashtags)
    .refine((value) => countHashtags(value) <= MAX_HASHTAGS, {
      message: `Use at most ${MAX_HASHTAGS} hashtags. Instagram refuses more.`
    })
});

export type SocialPostingSettingsInput = z.input<typeof socialPostingSettingsSchema>;
export type SocialPostingSettings = z.output<typeof socialPostingSettingsSchema>;

export const DEFAULT_SOCIAL_POSTING_SETTINGS: SocialPostingSettings = {
  captionTemplate: DEFAULT_CAPTION_TEMPLATE,
  delayMinutes: 0,
  enabled: false,
  hashtags: ""
};

/** The keys a platform admin copies out of a platform's developer site. */
export const socialAppSchema = z.object({
  appId: z
    .string()
    .trim()
    .min(1, "Enter the app ID.")
    .max(200)
    .regex(/^[\w.-]+$/, "That app ID has characters an app ID never has. Copy it again."),
  /** Empty keeps the one already saved. */
  appSecret: z
    .string()
    .trim()
    .max(500)
    .regex(/^\S*$/, "That app secret has a space in it. Copy it again."),
  loginConfigId: z
    .string()
    .trim()
    .max(100)
    .regex(/^\d*$/, "The login configuration ID is a number.")
});

export type SocialAppInput = z.input<typeof socialAppSchema>;

export const telegramConnectSchema = z.object({
  botToken: z
    .string()
    .trim()
    .regex(/^\d{5,20}:[A-Za-z0-9_-]{30,64}$/, "Paste the whole token BotFather gave you."),
  chat: z
    .string()
    .trim()
    // t.me/shop, @shop and shop are the same channel, however it was copied.
    .transform((value) => value.replace(/^(?:https?:\/\/)?t\.me\//i, "").replace(/^@/, ""))
    .pipe(
      z
        .string()
        .regex(
          /^(?:[A-Za-z][A-Za-z0-9_]{3,31}|-\d{5,20})$/,
          "Enter the channel's @username, or its numeric id for a private one."
        )
    )
    .transform((value) => (value.startsWith("-") ? value : `@${value}`))
});

export type TelegramConnectInput = z.input<typeof telegramConnectSchema>;

export const shareProductSchema = z.object({
  accountIds: z.array(z.string().min(1)).min(1, "Choose at least one account.").max(50),
  caption: z.string().trim().max(5000, "Keep the caption under 5,000 characters.").optional(),
  productId: z.string().min(1)
});

export type ShareProductInput = z.input<typeof shareProductSchema>;
