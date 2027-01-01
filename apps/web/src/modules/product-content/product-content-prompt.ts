import { cleanGeneratedValue, clampContent, contentPlainText } from "./product-content-text";
import {
  PRODUCT_CONTENT_FIELD_META,
  PRODUCT_CONTENT_LIMITS,
  type ProductContentField,
  type ProductContentLanguage,
  type ProductContentTone,
  type ProductContentValues
} from "./product-content.schema";
import type { ProductContentSubject } from "./product-content-composer";

/**
 * The prompt, in one place.
 *
 * Both bring-your-own-key providers get the same two blocks — an instruction
 * block that never varies with the product, and a request block that is
 * entirely this product's own facts. Splitting them that way is what lets the
 * instruction half be cached by a provider that supports it, and it keeps the
 * one place a seller's catalogue data is turned into a prompt readable in a
 * single screen.
 *
 * The model is asked for a flat JSON object keyed by field name, because the
 * caller writes those names into eight separate textareas and anything else is
 * a shape it would have to guess at.
 */

const LANGUAGE_INSTRUCTIONS: Record<ProductContentLanguage, string> = {
  bn: "Write every value in natural Bangla (bn-BD) as a Bangladeshi shopper would read it. The title and seoTitle are in Bangla script too, even when the product name you are given is English. Do not transliterate English sentences into Bangla script. Keywords may mix Bangla with the English terms buyers search for.",
  en: "Write every value in clear, plain English."
};

const LANGUAGE_NAMES: Record<ProductContentLanguage, string> = {
  bn: "Bangla",
  en: "English"
};

const TONE_INSTRUCTIONS: Record<ProductContentTone, string> = {
  friendly:
    "Warm and conversational, the way a good shopkeeper talks. No hype, no exclamation stacking.",
  premium:
    "Restrained and confident, the register of a considered brand. Short sentences. Never shout.",
  professional:
    "Factual and neutral. Lead with specifics; leave out adjectives that carry no information."
};

const FIELD_INSTRUCTIONS: Record<ProductContentField, string> = {
  description:
    "The product story in up to 4 short paragraphs, fewer when there is little to say. Separate paragraphs with a blank line. No headings and no greeting.",
  features:
    "Up to six highlights, one per line, no bullet characters and no numbering. Each one states a product fact you were given; write fewer rather than padding.",
  keywords:
    "Between six and twelve comma-separated search terms a buyer would actually type. Lowercase.",
  metaDescription: "One sentence for the search-result snippet. Include the product name.",
  seoTitle:
    "A search-result title with the product name first. No pipe-separated keyword stuffing beyond one qualifier.",
  shortDescription: "One sentence for product cards and listings.",
  socialCaption:
    "A Facebook or Instagram caption. Two or three short lines, which may state the price as given, then up to four hashtags on the last line.",
  title: "A clean product name. Refine what is there rather than inventing a new product."
};

export function buildProductContentSystemPrompt(params: {
  brandVoice: string | null;
  language: ProductContentLanguage;
  storeName: string;
  tone: ProductContentTone;
}) {
  const lines = [
    `You are a product copywriter for "${params.storeName}", an online shop.`,
    LANGUAGE_INSTRUCTIONS[params.language],
    `Tone: ${TONE_INSTRUCTIONS[params.tone]}`,
    "",
    "Rules:",
    "- Use only the product facts you are given. Never invent a material, a measurement, a certification, a warranty, a delivery time, a payment method, a stock level, or a discount.",
    "- If a fact is missing, write around it rather than guessing at it.",
    "- State the price only in socialCaption. The shop shows the live price beside everything else, and a copied one goes out of date.",
    "- Do not say the product is in stock, new, popular or best-selling; the facts do not tell you.",
    "- Never mention the cost price, the profit margin, or the shop's suppliers.",
    "- Answer with a single JSON object and nothing else. No markdown fence, no commentary.",
    "- Every value is a plain string: no HTML tags and no markdown.",
    "- Fill every key you are asked for, and add no others."
  ];

  if (params.brandVoice) {
    lines.push("", `The shop describes its own voice as: ${params.brandVoice}`);
  }

  return lines.join("\n");
}

export function buildProductContentUserPrompt(params: {
  fields: readonly ProductContentField[];
  instructions: string | null;
  language: ProductContentLanguage;
  subject: ProductContentSubject;
}) {
  const { fields, instructions, language, subject } = params;
  const facts: string[] = [`Product name: ${subject.title}`];

  if (subject.price) {
    facts.push(`Price: ${subject.currency} ${subject.price}`);
  } else if (subject.priceFrom) {
    facts.push(`Price: from ${subject.currency} ${subject.priceFrom}, depending on the option`);
  }

  if (subject.categoryName) {
    facts.push(`Category: ${subject.categoryName}`);
  }

  if (subject.brand) {
    facts.push(`Brand: ${subject.brand}`);
  }

  if (subject.tags.length) {
    facts.push(`Tags: ${subject.tags.join(", ")}`);
  }

  if (subject.options) {
    facts.push(`Options sold: ${subject.options}`);
  }

  if (subject.sku) {
    facts.push(`SKU: ${subject.sku}`);
  }

  // Either description may be the rich-text editor's HTML, and a model shown
  // tags spends its attention on them and sometimes writes them back.
  const shortDescription = contentPlainText(subject.shortDescription);
  const description = contentPlainText(subject.description);

  if (shortDescription) {
    facts.push(`Existing short description: ${shortDescription}`);
  }

  if (description) {
    facts.push(`Existing description: ${description}`);
  }

  if (subject.features) {
    facts.push(`Existing highlights:\n${subject.features}`);
  }

  if (subject.keywords) {
    facts.push(`Existing keywords: ${subject.keywords}`);
  }

  const requested = fields.map(
    (field) =>
      `- "${field}" (${PRODUCT_CONTENT_FIELD_META[field].label}, max ${PRODUCT_CONTENT_LIMITS[field]} characters): ${FIELD_INSTRUCTIONS[field]}`
  );
  const blocks = [
    "Product facts:",
    facts.join("\n"),
    "",
    "Return a JSON object with exactly these keys:",
    requested.join("\n")
  ];

  if (instructions) {
    blocks.push("", `The shop owner also asks: ${instructions}`);
  }

  // Last, because the facts are often in the other language and a small model
  // drifts to whichever it read most recently.
  blocks.push(
    "",
    `Write in ${LANGUAGE_NAMES[language]}, whatever language the facts above are in.${
      language === "bn" ? ` ${keepNames(subject)}` : ""
    }`
  );

  return blocks.join("\n");
}

/**
 * The two names a model must not respell. Asked for Bangla script it guesses at
 * both, and a shop's own name came back as a different word. They are quoted
 * because "keep brand names as written" made it leave whole titles in English.
 */
function keepNames(subject: ProductContentSubject) {
  const names = [subject.brand, subject.storeName].filter(Boolean).map((name) => `"${name}"`);

  return `Only ${names.join(" and ")} ${names.length > 1 ? "stay" : "stays"} in those exact letters; every other word of the title and seoTitle is in Bangla script.`;
}

/**
 * Read the provider's object into the eight fields, keeping only what was asked
 * for and only what is a non-empty string.
 *
 * A key the model invented is dropped rather than trusted, and an over-long
 * value is cut rather than rejected: the seller is about to read and edit every
 * one of these, so a slightly short text is a better outcome than an error.
 */
export function readProductContentJson(
  parsed: Record<string, unknown>,
  fields: readonly ProductContentField[]
): ProductContentValues {
  const answer = unwrapAnswer(parsed, fields);
  const values: ProductContentValues = {};

  for (const field of fields) {
    const entry = answer[field];
    // A model that answers `features` as an array is being helpful, not wrong.
    const raw = Array.isArray(entry)
      ? entry.filter((item) => typeof item === "string").join("\n")
      : entry;

    if (typeof raw !== "string") {
      continue;
    }

    const value = clampContent(
      field,
      cleanGeneratedValue(field, raw),
      PRODUCT_CONTENT_LIMITS[field]
    );

    if (value) {
      values[field] = value;
    }
  }

  return values;
}

/** The object holding the fields, when a model put it one level down. */
function unwrapAnswer(
  parsed: Record<string, unknown>,
  fields: readonly ProductContentField[]
): Record<string, unknown> {
  const holdsField = (value: Record<string, unknown>) => fields.some((field) => field in value);

  if (holdsField(parsed)) {
    return parsed;
  }

  const inner = Object.values(parsed).find(
    (value): value is Record<string, unknown> =>
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      holdsField(value as Record<string, unknown>)
  );

  return inner ?? parsed;
}
