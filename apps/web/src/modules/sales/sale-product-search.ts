import type { SaleProductOption } from "./sale-scan";

/**
 * How the sale form's product picker finds a product: by name, SKU, barcode,
 * category, brand, tag, or the name, SKU or barcode of one of its options.
 * Every word typed has to appear somewhere, in any order, so "hoodie black"
 * finds the black option of a hoodie. Pure, so `verify:sale-product-picker`
 * drives it without a browser.
 *
 * Ranking, best first: a product whose own or option's SKU or barcode is
 * exactly what was typed, then a name that starts with it, then a name that
 * holds every word, then anything else that matched. The catalogue's order
 * breaks ties, and a product in the trash always comes after the rest, since
 * it is listed only so an old sale's line can still show it.
 *
 * Searching only finds and shows: what a picked line costs and the stock it
 * is checked against are still decided by the form and the sale's own rules.
 */

/** At most this many rows are drawn at once; the rest are a keystroke away. */
export const SALE_PICKER_RESULT_LIMIT = 60;

/** Lower case, accents and spacing folded, so "Café  Latte" matches "cafe latte". */
export function normalizeSaleSearch(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

type IndexedProduct = { codes: string[]; haystack: string; title: string };

// Each catalogue row is folded once, not on every keystroke. Keyed by the row
// itself, so a catalogue the page sends again is folded afresh.
const indexed = new WeakMap<SaleProductOption, IndexedProduct>();

function indexProduct(product: SaleProductOption): IndexedProduct {
  const cached = indexed.get(product);

  if (cached) {
    return cached;
  }

  const variants = product.variants ?? [];
  const title = normalizeSaleSearch(product.title);
  const codes = [
    product.sku,
    product.barcode,
    ...variants.flatMap((variant) => [variant.sku, variant.barcode])
  ]
    .filter((code): code is string => Boolean(code))
    .map(normalizeSaleSearch);
  const words = [
    product.category,
    product.brand,
    ...(product.tags ?? []),
    ...variants.map((variant) => variant.title)
  ]
    .filter((word): word is string => Boolean(word))
    .map(normalizeSaleSearch);
  const entry = { codes, haystack: [title, ...codes, ...words].join("\n"), title };

  indexed.set(product, entry);

  return entry;
}

export function searchSaleProducts(
  products: readonly SaleProductOption[],
  query: string,
  category: string | null = null
): SaleProductOption[] {
  const typed = normalizeSaleSearch(query);
  const words = typed ? typed.split(" ") : [];
  const ranked: Array<{ index: number; product: SaleProductOption; rank: number }> = [];

  products.forEach((product, index) => {
    if (category !== null && product.category !== category) {
      return;
    }

    const trash = product.archived ? 10 : 0;

    if (!words.length) {
      ranked.push({ index, product, rank: trash });
      return;
    }

    const { codes, haystack, title } = indexProduct(product);

    if (!words.every((word) => haystack.includes(word))) {
      return;
    }

    const rank = codes.includes(typed)
      ? 0
      : title.startsWith(typed)
        ? 1
        : words.every((word) => title.includes(word))
          ? 2
          : 3;

    ranked.push({ index, product, rank: rank + trash });
  });

  return ranked.sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.product);
}

/**
 * The option a search names outright: typing an option's exact SKU or barcode
 * and picking its product picks that option too, as scanning it would.
 */
export function matchedSaleVariant(product: SaleProductOption, query: string) {
  const typed = normalizeSaleSearch(query);

  if (!typed) {
    return null;
  }

  return (
    (product.variants ?? []).find((variant) =>
      [variant.sku, variant.barcode].some(
        (code) => Boolean(code) && normalizeSaleSearch(code ?? "") === typed
      )
    ) ?? null
  );
}

/** The categories the catalogue uses, for the picker's filter chips, alphabetically. */
export function saleProductCategories(products: readonly SaleProductOption[]) {
  const names = new Set<string>();

  for (const product of products) {
    if (product.category) {
      names.add(product.category);
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * What the picker says about stock: a product with options sums their stock,
 * which is what it is sold from. A count at or below zero reads as out of stock.
 */
export function saleProductStock(product: SaleProductOption) {
  const variants = product.variants ?? [];
  const units = variants.length
    ? variants.reduce((sum, variant) => sum + Math.max(variant.stockQuantity, 0), 0)
    : product.stockQuantity;

  return { options: variants.length, units };
}

/** The lowest and highest price it sells at: its options' when it has any. */
export function saleProductPriceRange(product: SaleProductOption) {
  const prices = (
    product.variants?.length ? product.variants.map((variant) => variant.price) : [product.price]
  )
    .map(Number)
    .filter((value) => Number.isFinite(value));

  if (!prices.length) {
    return { max: 0, min: 0 };
  }

  return { max: Math.max(...prices), min: Math.min(...prices) };
}
