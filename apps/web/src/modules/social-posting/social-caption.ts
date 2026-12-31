import { SOCIAL_PLATFORM_DEFINITIONS, type SocialPlatform } from "./social-platforms";

/**
 * What a post says.
 *
 * Pure: the settings page previews with these same functions, so the preview is
 * the post. Built when the post is sent, never when it is queued, so a price
 * edited in between is the price that goes out.
 */

export const CAPTION_PLACEHOLDERS = [
  "title",
  "description",
  "price",
  "old_price",
  "store",
  "link",
  "hashtags"
] as const;

type CaptionPlaceholder = (typeof CAPTION_PLACEHOLDERS)[number];

export const CAPTION_TEMPLATE_LIMIT = 1500;

export const CAPTION_PRESETS = {
  bn: "✨ নতুন এসেছে: {title}\n\n{description}\n\n💰 দাম: {price}\n❌ আগের দাম: {old_price}\n🛒 অর্ডার করুন: {link}\n\n{hashtags}",
  en: "✨ New in: {title}\n\n{description}\n\n💰 Price: {price}\n❌ Was: {old_price}\n🛒 Order now: {link}\n\n{hashtags}"
} as const;

export const DEFAULT_CAPTION_TEMPLATE = CAPTION_PRESETS.bn;

export type CaptionProduct = {
  /** Plain text, already free of markup. */
  description: string;
  hashtags: string;
  link: string;
  /** Empty when nothing is struck through on the storefront either. */
  oldPrice: string;
  price: string;
  store: string;
  title: string;
};

/** How much of a description belongs in a caption at all, on any platform. */
const DESCRIPTION_LIMIT = 400;

export function buildCaption(input: {
  /** The seller's own words for this product. Replaces the template. */
  custom?: string | null | undefined;
  platform: SocialPlatform;
  product: CaptionProduct;
  template: string;
}) {
  const rules = SOCIAL_PLATFORM_DEFINITIONS[input.platform];
  const custom = input.custom?.trim();
  const link = rules.linkInCaption ? input.product.link : "";
  const template = custom ? withTemplateExtras(custom, input.template) : input.template;
  const fits = (text: string) => measureCaption(text, input.platform) <= rules.captionLimit;
  const render = (description: string, hashtags: string) =>
    capHashtags(
      renderCaption(template, { ...input.product, description, hashtags, link }),
      rules.maxHashtags
    );

  const full = clip(input.product.description, DESCRIPTION_LIMIT);

  // The description gives way first, then the hashtags. The price and the link
  // are what the post is for, so they go last or never.
  for (const length of [DESCRIPTION_LIMIT, 250, 120, 0]) {
    const caption = render(clip(full, length), input.product.hashtags);

    if (fits(caption)) {
      return caption;
    }
  }

  const bare = render("", "");

  return fits(bare) ? bare : cutKeepingLink(bare, link, fits);
}

/**
 * Fills the placeholders. A line whose placeholders all came out empty is left
 * out whole, so a product with no old price has no "Was:" with nothing after it.
 */
export function renderCaption(template: string, product: CaptionProduct) {
  const values: Record<CaptionPlaceholder, string> = {
    description: product.description,
    hashtags: product.hashtags,
    link: product.link,
    old_price: product.oldPrice,
    price: product.price,
    store: product.store,
    title: product.title
  };

  return template
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .flatMap((line) => {
      const used = CAPTION_PLACEHOLDERS.filter((name) => line.includes(`{${name}}`));

      if (used.length > 0 && used.every((name) => !values[name].trim())) {
        return [];
      }

      return [
        line.replace(/\{([a-z_]+)\}/g, (match, name: string) =>
          name in values ? values[name as CaptionPlaceholder] : match
        )
      ];
    })
    .join("\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * A product's own caption is written about the product, and usually without its
 * address. Where the shop's template carries the link or the hashtags, a custom
 * caption that has neither gets them too.
 */
function withTemplateExtras(custom: string, template: string) {
  const parts = [custom];

  if (template.includes("{link}") && !/\{link\}|https?:\/\//.test(custom)) {
    const line = template.split("\n").find((entry) => entry.includes("{link}")) ?? "{link}";

    // The template's own wording for it ("Order now: {link}"), when that line
    // says nothing else a placeholder would fill.
    parts.push((line.match(/\{[a-z_]+\}/g) ?? []).length === 1 ? line : "{link}");
  }

  if (template.includes("{hashtags}") && !/\{hashtags\}|#[^\s#]/.test(custom)) {
    parts.push("{hashtags}");
  }

  return parts.join("\n\n");
}

/**
 * A caption's length the way the platform counts it. Threads counts an emoji as
 * its UTF-8 bytes; everywhere else UTF-16 units, which never undercounts.
 */
export function measureCaption(text: string, platform: SocialPlatform) {
  if (platform !== "THREADS") {
    return text.length;
  }

  let total = 0;

  for (const character of text) {
    total += /\p{Extended_Pictographic}/u.test(character)
      ? new TextEncoder().encode(character).length
      : character.length;
  }

  return total;
}

/** "eid sale, #dress" becomes "#eid #sale #dress". Bangla tags work the same way. */
export function normalizeHashtags(value: string) {
  const seen = new Set<string>();

  for (const word of value.split(/[\s,#]+/)) {
    const tag = word.replace(/[^\p{L}\p{M}\p{N}_]/gu, "");

    if (tag) {
      seen.add(`#${tag}`);
    }
  }

  return [...seen].join(" ");
}

export function countHashtags(text: string) {
  return (text.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length;
}

/** Instagram refuses a post with 31 hashtags, so the extra ones lose their `#`-word. */
function capHashtags(text: string, max: number) {
  let count = 0;

  return text
    .replace(/#[\p{L}\p{M}\p{N}_]+/gu, (tag) => {
      count += 1;

      return count > max ? "" : tag;
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function cutKeepingLink(text: string, link: string, fits: (text: string) => boolean) {
  const body = link
    ? text
        .split("\n")
        .filter((line) => !line.includes(link))
        .join("\n")
    : text;
  const tail = link ? `\n\n${link}` : "";
  let characters = Array.from(body.trim());

  while (characters.length > 0 && !fits(`${characters.join("").trimEnd()}…${tail}`)) {
    characters = characters.slice(0, Math.floor(characters.length * 0.95));
  }

  return `${characters.join("").trimEnd()}…${tail}`;
}

/** Cuts on a word, and never through an emoji or a Bangla vowel sign. */
export function clip(value: string, max: number) {
  const text = value.trim();

  if (max <= 0) {
    return "";
  }

  if (text.length <= max) {
    return text;
  }

  const cut = text.slice(0, max);
  const space = cut.search(/\s\S*$/);
  const safe = space > max * 0.5 ? cut.slice(0, space) : Array.from(cut).slice(0, -1).join("");

  return `${safe.replace(/[\s,.;:।-]+$/u, "")}…`;
}

/** "৳1,250", with paisa only when there are any. */
export function formatCaptionPrice(amount: number, currency: string) {
  const digits = Number.isInteger(amount) ? 0 : 2;

  try {
    return new Intl.NumberFormat("en", {
      currency,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
      style: "currency"
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(digits)}`;
  }
}

/**
 * The price a caption quotes. A product sold by options has no price of its
 * own: the range of its active options is what a shopper will be asked to pay.
 */
export function captionPrices(input: {
  compareAtPrice: number | null;
  currency: string;
  price: number;
  variantPrices: number[];
}) {
  if (input.variantPrices.length > 0) {
    const low = Math.min(...input.variantPrices);
    const high = Math.max(...input.variantPrices);

    return {
      oldPrice: "",
      price:
        low === high
          ? formatCaptionPrice(low, input.currency)
          : `${formatCaptionPrice(low, input.currency)} – ${formatCaptionPrice(high, input.currency)}`
    };
  }

  return {
    // The storefront strikes a price through only when it is higher.
    oldPrice:
      input.compareAtPrice !== null && input.compareAtPrice > input.price
        ? formatCaptionPrice(input.compareAtPrice, input.currency)
        : "",
    price: formatCaptionPrice(input.price, input.currency)
  };
}
