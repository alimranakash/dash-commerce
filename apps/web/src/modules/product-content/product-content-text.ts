import { DESCRIPTION_TAG_PATTERN, decodeHtmlEntities } from "../products/product-description";
import type { ProductContentField } from "./product-content.schema";

/**
 * Reading and trimming product copy as text.
 *
 * A product's two descriptions are the rich-text editor's HTML as often as they
 * are plain text, while every engine reads and writes prose. These are the pure
 * helpers that keep the two apart: markup never reaches a prompt, is never
 * counted against a limit, and is never copied out of a model's answer.
 */

const LIST_MARKER = /^(?:[•▪●✓✔]\s*|[-*–—]\s+|[\d০-৯]{1,2}[.)]\s+)/;
const BLOCK_END = /^(?:blockquote|div|h[1-6]|li|ol|p|ul)$/;

/**
 * A description as the lines a shopper reads: tags gone, entities decoded, and
 * each paragraph, line break and list item on a line of its own.
 *
 * `productDescriptionText` is the one-line version of this. A prompt needs the
 * lines, because a list of five features run together is one unreadable fact.
 */
export function contentPlainText(value: string | null | undefined) {
  if (!value) {
    return "";
  }

  const withoutCode = value.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const withLines = withoutCode.replace(
    new RegExp(DESCRIPTION_TAG_PATTERN.source, "g"),
    (_tag: string, slash: string | undefined, rawName: string | undefined) => {
      const name = (rawName ?? "").toLowerCase();

      if (name === "br") {
        return "\n";
      }

      if (name === "li" && slash !== "/") {
        return "\n- ";
      }

      return slash === "/" && BLOCK_END.test(name) ? "\n" : "";
    }
  );

  return decodeHtmlEntities(withLines)
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Highlights, one per line, without the bullet or number a model or a seller put first. */
export function splitFeatureLines(value: string | null | undefined) {
  return (value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(LIST_MARKER, "").trim())
    .filter(Boolean);
}

/** Search terms, in order, each once however it was capitalised. */
export function splitKeywords(value: string | null | undefined) {
  const seen = new Set<string>();

  return (value ?? "")
    .split(/[,،\n]/)
    .map((entry) => entry.trim().replace(LIST_MARKER, "").replace(/^#+/, "").trim())
    .filter((entry) => {
      const key = entry.toLowerCase();

      if (!key || seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    });
}

/**
 * Cut one field to its limit where a reader would expect it to stop.
 *
 * Prose ends at a sentence when one ends late enough, highlights at a whole
 * line, keywords at a whole term, and anything else between two words.
 */
export function clampContent(field: ProductContentField, value: string, limit: number) {
  if (value.length <= limit) {
    return value;
  }

  const cut = value.slice(0, limit);

  if (field === "features" || field === "keywords") {
    const end = cut.lastIndexOf(field === "features" ? "\n" : ",");

    if (end > 0) {
      return cut.slice(0, end).trimEnd();
    }
  }

  if (field !== "title" && field !== "seoTitle") {
    const sentence = /^[\s\S]*[.!?।](?=\s)/.exec(cut)?.[0];

    if (sentence && sentence.length > limit * 0.5) {
      return sentence;
    }
  }

  const lastSpace = cut.lastIndexOf(" ");

  return (lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut)
    .replace(/[\s|,;:–—-]+$/u, "")
    .trimEnd();
}

/**
 * One field of an engine's answer, as the field it lands in expects it.
 *
 * Models add what they were asked not to: a tag, a `**bold**`, a bullet, quotes
 * around a title. All of it would be printed on the storefront as typed.
 */
export function cleanGeneratedValue(field: ProductContentField, raw: string) {
  const text = contentPlainText(raw)
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "");

  switch (field) {
    case "features":
      return splitFeatureLines(text).join("\n");
    case "keywords":
      return splitKeywords(text).join(", ");
    case "description":
    case "socialCaption":
      return text;
    default:
      return text
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^["“](.*)["”]$/, "$1")
        .trim();
  }
}
