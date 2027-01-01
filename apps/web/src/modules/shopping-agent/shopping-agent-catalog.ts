import { getCart } from "../cart/cart.service";
import { isCheckoutPhoneOtpRequired } from "../checkout/checkout-verification.service";
import { isFreeShippingLive } from "../free-shipping/free-shipping.render";
import { getFreeShippingRule } from "../free-shipping/free-shipping.service";
import { getEnabledPaymentMethods, isManualPaymentType } from "../payments/payment.service";
import { productDescriptionText } from "../products/product-description";
import {
  getStoreVariantOptions,
  type StoreVariantOption
} from "../products/product-variants.service";
import { getEnabledShippingRates } from "../shipping/shipping.service";
import { preorderLabel } from "../storefront/format";
import {
  getStorefrontCategories,
  getStorefrontProductBySlug,
  getStorefrontProductCount,
  getStorefrontProducts,
  getStorefrontProductsByIds
} from "../storefront/resolver";
import type { StorefrontProduct } from "../storefront/storefront.types";
import { translateShoppingQuery } from "./shopping-agent-intent";
import type {
  ShoppingAgentCartView,
  ShoppingAgentComparison,
  ShoppingAgentProductCard,
  ShoppingAgentToolArgs
} from "./shopping-agent.schema";

/**
 * Where the shopping agent's facts come from.
 *
 * Every read below goes through `storefront/resolver.ts`, `cart.service.ts`,
 * `shipping.service.ts` or `payment.service.ts` — the same four modules that
 * render the shop's own pages. That is not tidiness, it is the safety property:
 * `getStorefrontProducts` applies `publicProductWhere`, so a DRAFT or HIDDEN
 * product cannot be recommended by the agent for the same reason it cannot be
 * linked from the category page, and a price the chat quotes is the price the
 * product page shows because both read the same row.
 *
 * The moment this file wrote a Prisma query of its own, the agent could sell
 * something the storefront does not.
 *
 * Two boundaries are worth stating because they are invisible in the types:
 *
 * - **Tenancy.** Every function takes `storeId` first and scopes on it. This
 *   file never sees a store selector from a caller — the service passes the id
 *   `getStorefrontBySlug` resolved from the hostname the shopper is on.
 * - **Cost price never leaves.** `toProductCard` is an explicit field list, so a
 *   column added to `Product` next month cannot reach a shopper by being picked
 *   up in a spread. `costPrice` is the one that matters, and it is not below.
 */

/** Storefront-relative product URL. The base path is added by the caller. */
function productHref(basePath: string, slug: string) {
  return `${basePath}/products/${slug}`;
}

/**
 * What a shopper would pay and whether they could have it.
 *
 * A product with options is sold as its options: each has its own price and its
 * own shelf, and the product's own price and stock are not what the cart
 * charges or counts. So both are read from the options when there are any, and
 * only from the product when there are none.
 */
function offerFor(product: StorefrontProduct, variants: StoreVariantOption[]) {
  if (variants.length === 0) {
    return {
      available: product.stockQuantity > 0 || product.allowPreorder,
      availabilityLabel: availabilityLabelFor(product, product.stockQuantity, false),
      compareAtPrice: product.compareAtPrice ? product.compareAtPrice.toString() : null,
      price: product.price.toString(),
      priceFrom: false
    };
  }

  const byPrice = [...variants].sort((one, other) => Number(one.price) - Number(other.price));
  const price = byPrice[0]?.price ?? product.price.toString();
  const stock = variants.reduce((total, variant) => total + Math.max(0, variant.stockQuantity), 0);
  const keepsSelling = variants.some((variant) => variant.continueSelling);
  const was = product.compareAtPrice;

  return {
    available: stock > 0 || keepsSelling || product.allowPreorder,
    availabilityLabel: availabilityLabelFor(product, stock, keepsSelling),
    compareAtPrice: was && Number(was) > Number(price) ? was.toString() : null,
    price,
    priceFrom: Number(byPrice[byPrice.length - 1]?.price) > Number(price)
  };
}

/** Whether this many of one option can be sold. The rule `addToCart` enforces. */
export function variantInStock(
  product: { allowPreorder: boolean },
  variant: { continueSelling: boolean; stockQuantity: number },
  quantity = 1
) {
  return product.allowPreorder || variant.continueSelling || variant.stockQuantity >= quantity;
}

/**
 * Everything a card needs, and nothing else.
 *
 * `requiresVariantChoice` is the field that keeps the agent honest about what it
 * can do: a product with options cannot be added to a cart by one button without
 * the shopper choosing a size or colour, so the card links to the product page
 * instead of offering a button that would add the wrong thing.
 */
export function toProductCard(
  product: StorefrontProduct,
  context: { basePath: string; variants: StoreVariantOption[] }
): ShoppingAgentProductCard {
  const image = product.images[0];

  return {
    ...offerFor(product, context.variants),
    categoryName: product.category?.name ?? null,
    href: productHref(context.basePath, product.slug),
    id: product.id,
    imageAlt: image?.alt ?? product.title,
    imageUrl: image?.url ?? null,
    requiresVariantChoice: context.variants.length > 0,
    shortDescription: productDescriptionText(product.shortDescription) || null,
    title: product.title
  };
}

/**
 * The storefront's own vocabulary, not a second one.
 *
 * `StockStatus` renders these states on every product card in the shop; saying
 * "available" in the chat where the card beside it says "Out of stock" would be
 * the agent contradicting the page it is sitting on.
 */
function availabilityLabelFor(
  product: { allowPreorder: boolean; preorderReleaseAt: Date | null },
  stock: number,
  keepsSelling: boolean
) {
  if (stock > 0) {
    return `${stock} in stock`;
  }

  if (product.allowPreorder) {
    return preorderLabel(product.preorderReleaseAt);
  }

  return keepsSelling ? "Available to order" : "Out of stock";
}

type CatalogueQuery = NonNullable<Exclude<Parameters<typeof getStorefrontProducts>[1], number>>;

export type CatalogueLine = ReturnType<typeof toCatalogueLine>;

export type CatalogueSearchResult = {
  /** How many products match in all, which may be more than are listed. */
  matched: number;
  /** Set when nothing matched, saying what `otherProducts` are instead. */
  note?: string;
  otherProducts?: CatalogueLine[];
  otherProductsAre?: NearestKind;
  products: CatalogueLine[];
};

/**
 * The catalogue as the model reads it, one line per product.
 *
 * Compact on purpose: this text is spent out of the merchant's own API
 * allowance on every turn, and a full row per product would triple it for
 * fields no recommendation depends on.
 *
 * A search that finds nothing says so *and* brings back the nearest thing the
 * shop does sell, because a model handed an empty list fills it: asked for a
 * television, one offered perfume from a shop that has never stocked any.
 */
export async function searchCatalogue(
  storeId: string,
  args: ShoppingAgentToolArgs["search_products"]
): Promise<CatalogueSearchResult> {
  const category = args.categorySlug ? await findCategory(storeId, args.categorySlug) : null;
  // A category the shop does not have is a word to search for, not a filter that
  // matches nothing.
  const query = args.query ?? (category ? undefined : args.categorySlug);
  const filters: CatalogueQuery = {
    ...(args.availability ? { availability: args.availability } : {}),
    ...(args.maxPrice === undefined ? {} : { maxPrice: args.maxPrice }),
    ...(args.minPrice === undefined ? {} : { minPrice: args.minPrice })
  };
  const inCategory: CatalogueQuery = category ? { categorySlug: category.slug } : {};

  // The shopper's own words first, then the same words in English: a catalogue
  // titled in English is what most of these shops have, and "শাড়ি" finds
  // nothing in it.
  for (const words of wordings(query)) {
    const asked: CatalogueQuery = {
      ...inCategory,
      ...filters,
      ...(words ? { search: words } : {})
    };
    const products = await getStorefrontProducts(storeId, {
      ...asked,
      sort: args.sort,
      take: args.limit
    });

    if (products.length > 0) {
      return {
        matched:
          products.length < args.limit
            ? products.length
            : await getStorefrontProductCount(storeId, asked),
        products: await toCatalogueLines(storeId, products)
      };
    }
  }

  const nearest = await findNearest(storeId, {
    filters,
    inCategory,
    limit: args.limit,
    query
  });

  return {
    matched: 0,
    note: NEAREST_NOTES[nearest.kind],
    otherProducts: await toCatalogueLines(storeId, nearest.products),
    otherProductsAre: nearest.kind,
    products: []
  };
}

type NearestKind = "best-sellers" | "same-category" | "same-kind";

const NEAREST_NOTES: Record<NearestKind, string> = {
  "best-sellers":
    "This shop does not sell that. otherProducts are its best sellers, which are something else.",
  "same-category": "Nothing matches those words. otherProducts are from the same category.",
  "same-kind":
    "Nothing matches that price or stock limit. otherProducts are the same kind of product outside it."
};

/** What to show a shopper whose search found nothing, nearest first. */
async function findNearest(
  storeId: string,
  params: {
    filters: CatalogueQuery;
    inCategory: CatalogueQuery;
    limit: number;
    query: string | undefined;
  }
): Promise<{ kind: NearestKind; products: StorefrontProduct[] }> {
  const { filters, inCategory, limit, query } = params;
  const filtered = Object.keys(filters).length > 0;

  if (filtered && (query || inCategory.categorySlug)) {
    for (const words of wordings(query)) {
      const products = await getStorefrontProducts(storeId, {
        ...inCategory,
        ...(words ? { search: words } : {}),
        sort: filters.maxPrice === undefined ? "relevance" : "price-asc",
        take: limit
      });

      if (products.length > 0) {
        return { kind: "same-kind", products };
      }
    }
  }

  if (query && inCategory.categorySlug) {
    const products = await getStorefrontProducts(storeId, {
      ...inCategory,
      ...filters,
      take: limit
    });

    if (products.length > 0) {
      return { kind: "same-category", products };
    }
  }

  return {
    kind: "best-sellers",
    products: await getStorefrontProducts(storeId, { sort: "best-selling", take: limit })
  };
}

function wordings(query: string | undefined) {
  const translated = query ? translateShoppingQuery(query) : null;

  return translated && translated !== query ? [query, translated] : [query];
}

/** By slug or by name, because a model is as likely to write one as the other. */
async function findCategory(storeId: string, named: string) {
  const wanted = named.trim().toLowerCase();
  const categories = await getStorefrontCategories(storeId);

  return (
    categories.find((category) => category.slug.toLowerCase() === wanted) ??
    categories.find((category) => category.name.trim().toLowerCase() === wanted) ??
    null
  );
}

/** Enough for three colours in four sizes; the rest are on the product page. */
const LINE_VARIANT_LIMIT = 12;

async function toCatalogueLines(storeId: string, products: StorefrontProduct[]) {
  const variants = await readVariants(storeId, products);

  return products.map((product) => toCatalogueLine(product, variants.get(product.id) ?? []));
}

/**
 * The options ride on the search line rather than waiting for a second look-up.
 *
 * There is one round of reading per message, so a line that did not mention them
 * left the model to say a doll in two colours "comes in one standard design",
 * and left "add the black one" with no option id to add.
 */
function toCatalogueLine(product: StorefrontProduct, variants: StoreVariantOption[]) {
  const offer = offerFor(product, variants);

  return {
    availability: offer.availabilityLabel,
    category: product.category?.name ?? null,
    compareAtPrice: offer.compareAtPrice,
    id: product.id,
    options: optionSummary(variants),
    price: offer.price,
    summary: truncate(productDescriptionText(product.shortDescription ?? product.description), 220),
    title: product.title,
    ...(variants.length
      ? {
          variants: variants.slice(0, LINE_VARIANT_LIMIT).map((variant) => ({
            id: variant.id,
            inStock: variantInStock(product, variant),
            ...(variant.price === offer.price ? {} : { price: variant.price }),
            title: variant.title
          }))
        }
      : {})
  };
}

/** `Color: Black, Red; Size: M, L`, or a plain statement that there are none. */
function optionSummary(variants: StoreVariantOption[]) {
  const values = new Map<string, Set<string>>();

  for (const variant of variants) {
    for (const [name, value] of Object.entries(variant.options)) {
      values.set(name, (values.get(name) ?? new Set()).add(value));
    }
  }

  return values.size
    ? [...values].map(([name, set]) => `${name}: ${[...set].join(", ")}`).join("; ")
    : variants.length
      ? variants.map((variant) => variant.title).join(", ")
      : "none";
}

export async function readVariants(storeId: string, products: Array<{ id: string }>) {
  return products.length
    ? getStoreVariantOptions(
        storeId,
        products.map((product) => product.id)
      )
    : new Map<string, StoreVariantOption[]>();
}

/**
 * One product in full, variants included.
 *
 * The variant rows are what let the agent answer "do you have it in medium" and
 * "is the black one cheaper" from the catalogue rather than from a guess — and
 * they carry the ids `add_to_cart` needs, so a shopper who names a size gets the
 * right line rather than the default one.
 */
export async function readProductDetails(storeId: string, productId: string) {
  const product = await findPublicProduct(storeId, productId);

  return product ? toProductDetails(storeId, product) : null;
}

/** The product whose page the shopper has open, or null anywhere else. */
export async function readCurrentProduct(storeId: string, productSlug: string | undefined) {
  const product = productSlug ? await getStorefrontProductBySlug(storeId, productSlug) : null;

  return product ? toProductDetails(storeId, product) : null;
}

async function toProductDetails(storeId: string, product: StorefrontProduct) {
  const variants = (await readVariants(storeId, [product])).get(product.id) ?? [];

  return {
    ...toCatalogueLine(product, variants),
    description: truncate(productDescriptionText(product.description), 1200),
    sku: product.sku,
    ...(variants.length
      ? {
          variants: variants.slice(0, 20).map((variant) => ({
            id: variant.id,
            inStock: variantInStock(product, variant),
            price: variant.price,
            stockQuantity: variant.stockQuantity,
            title: variant.title
          }))
        }
      : {})
  };
}

/**
 * Two to four products side by side.
 *
 * Built here rather than left to the model because a comparison is exactly where
 * a language model is most likely to be confidently wrong: it is a table of
 * numbers that all look alike. Every cell below is read from the catalogue row,
 * so the worst the model can do is choose an odd pair to compare.
 */
export async function compareProducts(
  storeId: string,
  productIds: string[],
  basePath: string
): Promise<ShoppingAgentComparison | null> {
  const products = await findPublicProducts(storeId, productIds);

  if (products.length < 2) {
    return null;
  }

  const variants = await readVariants(storeId, products);
  const offers = products.map((product) => offerFor(product, variants.get(product.id) ?? []));

  return {
    products: products.map((product) => ({
      href: productHref(basePath, product.slug),
      id: product.id,
      title: product.title
    })),
    rows: [
      {
        label: offers.some((offer) => offer.priceFrom) ? "Price from" : "Price",
        values: offers.map((offer) => offer.price)
      },
      { label: "Was", values: offers.map((offer) => offer.compareAtPrice ?? "—") },
      { label: "You save", values: offers.map((offer) => savingFor(offer)) },
      { label: "Availability", values: offers.map((offer) => offer.availabilityLabel) },
      { label: "Category", values: products.map((product) => product.category?.name ?? "—") },
      {
        label: "Options",
        values: products.map((product) => {
          const options = optionSummary(variants.get(product.id) ?? []);

          return options === "none" ? "—" : options;
        })
      }
    ]
  };
}

function savingFor(offer: { compareAtPrice: string | null; price: string }) {
  const price = Number(offer.price);
  const was = Number(offer.compareAtPrice ?? 0);

  if (!Number.isFinite(was) || !Number.isFinite(price) || was <= price) {
    return "—";
  }

  return (was - price).toFixed(2);
}

export async function listCatalogueCategories(storeId: string) {
  const categories = await getStorefrontCategories(storeId);

  return {
    categories: categories.map((category) => ({
      name: category.name,
      slug: category.slug
    }))
  };
}

/**
 * What the shopper has to agree to before an order can exist.
 *
 * The shipping rate ids are the important half: `checkoutSchema` takes an id,
 * not a district name, so without this tool the model cannot propose an order at
 * all — which is the intended failure. `phoneVerificationRequired` is the other
 * half, and it is why the agent knows in advance that a cash-on-delivery order
 * at this shop has to finish on the checkout page. `freeDelivery` is the rule
 * checkout itself charges by, so an offer is mentioned exactly when it is real.
 */
export async function readStoreInfo(store: { currency: string; id: string; name: string }) {
  const [paymentMethods, shippingRates, phoneVerificationRequired, freeShipping] =
    await Promise.all([
      getEnabledPaymentMethods(store.id),
      getEnabledShippingRates(store.id),
      isCheckoutPhoneOtpRequired(store.id),
      getFreeShippingRule(store.id)
    ]);
  const freeZones = new Set(freeShipping.zoneIds);

  return {
    currency: store.currency,
    freeDelivery: isFreeShippingLive(freeShipping)
      ? {
          areas: shippingRates.some((rate) => freeZones.size && !freeZones.has(rate.zoneId))
            ? [
                ...new Set(
                  shippingRates
                    .filter((rate) => freeZones.has(rate.zoneId))
                    .map((rate) => rate.zone.name)
                )
              ]
            : "everywhere",
          onOrdersFrom:
            freeShipping.threshold > 0 ? freeShipping.threshold : "only on products marked for it"
        }
      : null,
    paymentMethods: paymentMethods.map((method) => ({
      accountNumber: method.accountNumber,
      description: method.description,
      /** Manual wallets need a transaction id the shopper has to have paid to get. */
      needsPaymentReference: isManualPaymentType(method.type),
      name: method.name,
      type: method.type
    })),
    phoneVerificationRequired,
    shippingRates: shippingRates.map((rate) => ({
      amount: rate.amount.toString(),
      area: rate.area,
      city: rate.city,
      district: rate.district,
      id: rate.id,
      name: rate.name,
      zone: rate.zone.name
    })),
    storeName: store.name
  };
}

/**
 * The shopper's own cart.
 *
 * Read through `cart.service.ts`, so it is the cookie the storefront header
 * counts and the checkout page prices — not a second basket the agent keeps.
 * Adding from the chat and adding from a product page put a line in the same
 * place, which is what makes the handoff to checkout work at all.
 */
export async function readCartView(
  storeId: string,
  basePath: string
): Promise<ShoppingAgentCartView> {
  const cart = await getCart(storeId);

  return {
    checkoutHref: `${basePath}/checkout`,
    itemCount: cart.totals.itemCount,
    lines: cart.items.map((item) => ({
      lineId: item.lineId,
      lineTotal: item.lineTotal,
      quantity: item.quantity,
      title: item.variantTitle ? `${item.title} — ${item.variantTitle}` : item.title
    })),
    subtotal: cart.totals.subtotal
  };
}

/**
 * A product by id, but only if this store sells it publicly.
 *
 * The re-read is the check: an id the model invented, an id copied from another
 * shop, or an id for something the seller has since hidden all come back null,
 * and the caller drops the card or the Confirm button rather than rendering one
 * that would fail.
 */
export async function findPublicProduct(storeId: string, productId: string) {
  const products = await findPublicProducts(storeId, [productId]);

  return products[0] ?? null;
}

export async function findPublicProducts(storeId: string, productIds: string[]) {
  return getStorefrontProductsByIds(storeId, productIds.slice(0, 12));
}

function truncate(value: string | null | undefined, max: number) {
  const trimmed = value?.trim();

  if (!trimmed) {
    return null;
  }

  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}
