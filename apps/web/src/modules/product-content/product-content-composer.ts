import {
  clampContent,
  contentPlainText,
  splitFeatureLines,
  splitKeywords
} from "./product-content-text";
import {
  PRODUCT_CONTENT_LIMITS,
  type ProductContentField,
  type ProductContentLanguage,
  type ProductContentTone,
  type ProductContentValues
} from "./product-content.schema";

/**
 * Everything the composer is allowed to know, which is exactly what the store's
 * own product row already says. Same shape the StoreOS request is built from,
 * so the two paths cannot disagree about what a product is.
 */
export type ProductContentSubject = {
  brand: string | null;
  categoryName: string | null;
  currency: string;
  description: string | null;
  features: string | null;
  keywords: string | null;
  /** The choices a shopper picks between: "Color: Black, Mint; Size: M, L". */
  options: string | null;
  /** Null when none is set yet, or when the options are priced differently. */
  price: string | null;
  /** The lowest option price, when they differ. */
  priceFrom: string | null;
  /** Null while the product is still a form nobody has saved. */
  productId: string | null;
  shortDescription: string | null;
  sku: string | null;
  storeName: string;
  tags: string[];
  title: string;
};

type Phrases = {
  callToAction: string;
  closing: string;
  descriptionOpening: (name: string, storeName: string) => string;
  metaDescription: (name: string, storeName: string) => string;
  shortDescription: (name: string, storeName: string) => string;
  socialOpening: (name: string, price: string | null) => string;
};

type FactLabels = {
  brand: string;
  category: string;
  sku: string;
};

/**
 * The offline composer.
 *
 * It is not a language model and does not pretend to be one: it arranges facts
 * that are already on the product row into sentences, in the seller's chosen
 * language and register. Every draft it returns is labelled `template` by the
 * service so the editor can say plainly where the words came from.
 *
 * It may only say what the row says. A delivery promise, a payment method, a
 * stock level or a quality is not on the row, so no sentence below mentions one:
 * this text is one click from a storefront, and the shopper holds the shop to it.
 * The price appears in the social caption alone, as the storefront shows the
 * live one beside everything else.
 *
 * It exists because "StoreIM AI is not connected" should not leave the studio with
 * nothing to show. A seller on a store whose platform link is not provisioned
 * still gets a first draft to edit, and the moment StoreOS is reachable the
 * same button returns real generated copy instead.
 */
export function composeProductContent(params: {
  fields: readonly ProductContentField[];
  language: ProductContentLanguage;
  subject: ProductContentSubject;
  tone: ProductContentTone;
}): ProductContentValues {
  const { fields, language, subject, tone } = params;
  const phrases = PHRASES[language][tone];
  const values: ProductContentValues = {};

  for (const field of fields) {
    const value = composeField({ field, language, phrases, subject });

    if (value) {
      values[field] = clampContent(field, value, PRODUCT_CONTENT_LIMITS[field]);
    }
  }

  return values;
}

function composeField(params: {
  field: ProductContentField;
  language: ProductContentLanguage;
  phrases: Phrases;
  subject: ProductContentSubject;
}) {
  const { field, language, phrases, subject } = params;
  const name = composeTitle(subject);
  const own = ownProse(subject, language);

  switch (field) {
    case "title":
      return name;
    // Nothing at all when the seller already has one: a template is no
    // improvement on it, and their own words back as text would lose its formatting.
    case "shortDescription":
      return own.shortDescription ? "" : phrases.shortDescription(name, subject.storeName);
    case "description":
      return own.description ? "" : composeDescription({ language, name, phrases, subject });
    case "features":
      return composeFeatures(subject, language).join("\n");
    case "seoTitle":
      return composeSeoTitle(subject);
    case "metaDescription":
      return (
        oneLine(own.shortDescription || own.description) ||
        `${phrases.metaDescription(name, subject.storeName)} ${phrases.callToAction}`
      );
    case "keywords":
      return composeKeywords(subject).join(", ");
    case "socialCaption":
      return composeSocialCaption({ language, name, phrases, subject });
  }
}

/**
 * The seller's own two descriptions as text, when they are in the language being
 * asked for. An English sentence under a Bangla heading is not a Bangla draft.
 */
function ownProse(subject: ProductContentSubject, language: ProductContentLanguage) {
  const read = (value: string | null) => {
    const text = contentPlainText(value);

    return /[\u0980-\u09ff]/.test(text) === (language === "bn") ? text : "";
  };

  return {
    description: read(subject.description),
    shortDescription: read(subject.shortDescription)
  };
}

function oneLine(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * The title is the one field with nothing to derive from but itself, so the
 * composer refines rather than invents: it puts the brand in front when the
 * existing title does not already carry it. Not the category, which reads as
 * part of the name: "Cotton Panjabi Slim Fit Panjabi".
 */
function composeTitle(subject: ProductContentSubject) {
  return !subject.brand || includesWord(subject.title, subject.brand)
    ? subject.title
    : `${subject.brand} ${subject.title}`;
}

function composeSeoTitle(subject: ProductContentSubject) {
  const parts = [subject.title, subject.brand ?? subject.categoryName, subject.storeName].filter(
    (part): part is string => Boolean(part)
  );
  const seen: string[] = [];

  for (const part of parts) {
    // A part that does not fit is left out whole rather than cut in half.
    if (
      !seen.some((existing) => includesWord(existing, part)) &&
      (seen.length === 0 || [...seen, part].join(" | ").length <= PRODUCT_CONTENT_LIMITS.seoTitle)
    ) {
      seen.push(part);
    }
  }

  return seen.join(" | ");
}

function composeDescription(params: {
  language: ProductContentLanguage;
  name: string;
  phrases: Phrases;
  subject: ProductContentSubject;
}) {
  const { language, name, phrases, subject } = params;
  const facts = composeFeatures(subject, language).map((feature) => `• ${feature}`);

  return [
    phrases.descriptionOpening(name, subject.storeName),
    ownProse(subject, language).shortDescription,
    facts.join("\n"),
    phrases.closing
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The seller's own highlights win when they exist, so re-running the studio
 * never replaces hand-written bullets with weaker ones. A product with none gets
 * its catalogue details as a list, and one with no details gets nothing.
 */
function composeFeatures(subject: ProductContentSubject, language: ProductContentLanguage) {
  const existing = splitFeatureLines(subject.features);

  if (existing.length) {
    return existing;
  }

  const labels = FACT_LABELS[language];

  return [
    subject.brand ? `${labels.brand}: ${subject.brand}` : "",
    subject.categoryName ? `${labels.category}: ${subject.categoryName}` : "",
    ...(subject.options ? subject.options.split("; ") : []),
    subject.sku ? `${labels.sku}: ${subject.sku}` : ""
  ].filter(Boolean);
}

function composeKeywords(subject: ProductContentSubject) {
  const candidates = [
    subject.title,
    subject.brand,
    subject.categoryName,
    ...subject.tags,
    ...splitKeywords(subject.keywords),
    subject.storeName
  ];
  const keywords: string[] = [];

  for (const candidate of candidates) {
    const value = candidate?.trim().toLowerCase();

    if (value && !keywords.includes(value)) {
      keywords.push(value);
    }
  }

  return keywords.slice(0, 12);
}

function composeSocialCaption(params: {
  language: ProductContentLanguage;
  name: string;
  phrases: Phrases;
  subject: ProductContentSubject;
}) {
  const { language, name, phrases, subject } = params;
  // \p{M} keeps Bangla vowel signs, which are marks and not letters: without it
  // "ঘড়ি" becomes a hashtag nobody can read.
  const hashtags = composeKeywords(subject)
    .map((keyword) => keyword.replace(/[^\p{L}\p{M}\p{N}]+/gu, ""))
    .filter((keyword) => keyword && keyword.length <= 30)
    .slice(0, 4)
    .map((keyword) => `#${keyword}`);

  return [
    phrases.socialOpening(name, priceLabel(subject, language)),
    ownProse(subject, language).shortDescription,
    phrases.callToAction,
    hashtags.join(" ")
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Price as the caption quotes it. The currency code rather than a symbol,
 * because `store.currency` is a code; Bangla says taka the way a shopper does.
 */
function priceLabel(subject: ProductContentSubject, language: ProductContentLanguage) {
  if (!subject.price) {
    return null;
  }

  const amount = subject.price.replace(/\.0+$/, "");

  return language === "bn" && subject.currency === "BDT"
    ? `${amount} টাকা`
    : `${subject.currency} ${amount}`;
}

const FACT_LABELS: Record<ProductContentLanguage, FactLabels> = {
  bn: { brand: "ব্র্যান্ড", category: "ক্যাটাগরি", sku: "পণ্য কোড" },
  en: { brand: "Brand", category: "Category", sku: "Product code" }
};

/**
 * Register, per language.
 *
 * Three tones rather than a free-text style prompt: the composer can only vary
 * what it has sentences for, and offering a box that quietly does nothing would
 * be worse than offering three choices that visibly do something. StoreOS gets
 * the same tone value and is free to do more with it.
 */
const PHRASES: Record<ProductContentLanguage, Record<ProductContentTone, Phrases>> = {
  bn: {
    friendly: {
      callToAction: "আজই অর্ডার করুন।",
      closing: "কিছু জানতে চাইলে আমাদের মেসেজ করুন।",
      descriptionOpening: (name, storeName) => `${name} পাবেন ${storeName}-এ।`,
      metaDescription: (name, storeName) => `${name} কিনুন ${storeName} থেকে।`,
      shortDescription: (name, storeName) => `${name}, পাবেন ${storeName}-এ।`,
      socialOpening: (name, price) => `🛍️ ${name}।${price ? ` দাম ${price}।` : ""}`
    },
    premium: {
      callToAction: "আমাদের শপে দেখে নিন।",
      closing: "বিস্তারিত জানতে আমাদের মেসেজ করুন।",
      descriptionOpening: (name, storeName) => `${name}, ${storeName}-এর সংগ্রহ থেকে।`,
      metaDescription: (name, storeName) => `${name}, ${storeName}-এর সংগ্রহ থেকে।`,
      shortDescription: (name, storeName) => `${name}, ${storeName}-এর সংগ্রহ থেকে।`,
      socialOpening: (name, price) => `✨ ${name}।${price ? ` মূল্য ${price}।` : ""}`
    },
    professional: {
      callToAction: "অর্ডার করতে পণ্যের পাতায় যান।",
      closing: "বর্তমান মূল্য পণ্যের পাতায় দেখুন।",
      descriptionOpening: (name, storeName) => `${name} ${storeName}-এর ক্যাটালগের একটি পণ্য।`,
      metaDescription: (name, storeName) => `${name}, বিক্রেতা ${storeName}।`,
      shortDescription: (name, storeName) => `${name}, বিক্রেতা ${storeName}।`,
      socialOpening: (name, price) => `${name}।${price ? ` মূল্য: ${price}।` : ""}`
    }
  },
  en: {
    friendly: {
      callToAction: "Order yours today.",
      closing: "Questions? Send us a message.",
      descriptionOpening: (name, storeName) => `Meet ${name}, from ${storeName}.`,
      metaDescription: (name, storeName) => `Buy ${name} at ${storeName}.`,
      shortDescription: (name, storeName) => `${name}, from ${storeName}.`,
      socialOpening: (name, price) => `🛍️ ${name}${price ? `, ${price}` : ""}.`
    },
    premium: {
      callToAction: "View it in our shop.",
      closing: "Message us for any detail you would like to know.",
      descriptionOpening: (name, storeName) => `${name}, from the ${storeName} collection.`,
      metaDescription: (name, storeName) => `${name}, from the ${storeName} collection.`,
      shortDescription: (name, storeName) => `${name}, from the ${storeName} collection.`,
      socialOpening: (name, price) => `✨ ${name}.${price ? ` ${price}.` : ""}`
    },
    professional: {
      callToAction: "See the product page to order.",
      closing: "See the product page for the current price.",
      descriptionOpening: (name, storeName) => `${name} is part of the ${storeName} catalogue.`,
      metaDescription: (name, storeName) => `${name}, sold by ${storeName}.`,
      shortDescription: (name, storeName) => `${name}, sold by ${storeName}.`,
      socialOpening: (name, price) => `${name}.${price ? ` Price: ${price}.` : ""}`
    }
  }
};

/** Case-insensitive whole-value containment, so "Nike" is not re-appended to "Nike Air". */
function includesWord(haystack: string, needle: string) {
  return haystack.toLowerCase().includes(needle.trim().toLowerCase());
}
