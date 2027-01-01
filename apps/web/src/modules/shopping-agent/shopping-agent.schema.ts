import { z } from "zod";
import { checkoutSchema } from "../checkout/checkout.schema";

/**
 * The AI Shopping Agent's contract.
 *
 * The shopper-facing twin of `store-copilot.schema.ts`, and deliberately the
 * same shape: everything the agent may *read* is a tool in the table below,
 * everything it may *change* is a member of `shoppingAgentActionSchema`, and the
 * service dispatches on those two enums so a capability the model invents
 * resolves to nothing rather than to a query.
 *
 * What differs is who is on the other end. The copilot answers the merchant, who
 * may see every column of their own store; this answers a member of the public,
 * so the read tools are built on `storefront/resolver.ts` — the same functions
 * that render the shop's own pages — and can therefore only ever surface a
 * product that is already ACTIVE and PUBLIC. There is no redaction step here
 * because there is nothing to redact: the agent is reading the shop window.
 *
 * The order half is built by narrowing `checkoutSchema` rather than restating
 * it. That is what makes a proposal which parses here one `createCheckoutOrder`
 * can already execute — the same relationship the copilot's actions have with
 * the AI API's body schemas — so the coupon, stock, plan, blocklist and
 * verification rules a shopper meets on the checkout page are the ones they meet
 * in the chat, because it is literally the same function.
 */

/* -------------------------------------------------------------------------- */
/*                                    Tools                                   */
/* -------------------------------------------------------------------------- */

export const SHOPPING_AGENT_TOOLS = [
  "compare_products",
  "list_categories",
  "product_details",
  "search_products",
  "store_info",
  "view_cart"
] as const;

export type ShoppingAgentTool = (typeof SHOPPING_AGENT_TOOLS)[number];

/**
 * How many products one tool may put in front of the model.
 *
 * Lower than the copilot's twenty. A shopper asked for a recommendation, not a
 * catalogue dump: past about eight the answer stops being a recommendation, and
 * the storefront's own filtered listing is the better page for them anyway.
 */
export const SHOPPING_AGENT_ROW_LIMIT = 8;
export const SHOPPING_AGENT_ROW_DEFAULT = 4;

/** Four is already a table nobody can read on a phone. */
export const SHOPPING_AGENT_COMPARE_LIMIT = 4;

/**
 * A model writes "not applicable" as `null`, `""` or `0` as often as it leaves
 * the key out, and each of those coerced to a real filter: `"maxPrice": null`
 * became "at most 0 taka", and the shopper was told the shop sells nothing. So
 * every argument below is read on its own and one that makes no sense is read as
 * one that was not given, never as a reason to refuse the search.
 */
const rowLimitSchema = z.preprocess((value) => {
  const rows = Math.round(Number(value));

  return rows >= 1 ? Math.min(rows, SHOPPING_AGENT_ROW_LIMIT) : SHOPPING_AGENT_ROW_DEFAULT;
}, z.number());

const productIdSchema = z.string().trim().min(1).max(60);

const moneySchema = z.preprocess((value) => {
  const amount = typeof value === "string" ? Number(value.replace(/[^\d.]/g, "")) : value;

  return typeof amount === "number" && amount > 0 && amount <= 99999999 ? amount : undefined;
}, z.number().optional());

const productIdListSchema = z
  .preprocess(
    (value) =>
      Array.isArray(value)
        ? [...new Set(value.filter((id): id is string => typeof id === "string" && id !== ""))]
        : [],
    z.array(z.string())
  )
  .transform((ids) => ids.map((id) => id.trim()).slice(0, SHOPPING_AGENT_COMPARE_LIMIT));

export const shoppingAgentSortSchema = z.enum([
  "best-selling",
  "newest",
  "price-asc",
  "price-desc",
  "relevance"
]);

/**
 * One args schema per tool, everything optional or defaulted.
 *
 * A model that garbles its arguments should still get the obvious answer — a
 * search with no sort is a relevance search — so the defaults below are the
 * reading a shopper would expect rather than the widest one. Only the product
 * ids have no default: there is no sensible "some product".
 */
export const shoppingAgentToolArgSchemas = {
  compare_products: z.object({
    productIds: productIdListSchema.refine((ids) => ids.length >= 2)
  }),
  list_categories: z.object({}),
  product_details: z.object({
    productId: productIdSchema
  }),
  search_products: z.object({
    availability: z.enum(["in-stock", "out-of-stock"]).optional().catch(undefined),
    categorySlug: z.string().trim().min(1).max(140).optional().catch(undefined),
    limit: rowLimitSchema,
    maxPrice: moneySchema,
    minPrice: moneySchema,
    query: z.string().trim().min(1).max(160).optional().catch(undefined),
    sort: shoppingAgentSortSchema.default("relevance").catch("relevance")
  }),
  store_info: z.object({}),
  view_cart: z.object({})
} as const;

export type ShoppingAgentToolArgs = {
  [Tool in ShoppingAgentTool]: z.infer<(typeof shoppingAgentToolArgSchemas)[Tool]>;
};

/** What the model is told each tool answers. Rendered into the system prompt. */
export const SHOPPING_AGENT_TOOL_DESCRIPTIONS: Record<ShoppingAgentTool, string> = {
  compare_products:
    "Two to four products side by side: price, saving, availability, category and options. Args: productIds (2-4 ids from a search).",
  list_categories: "Every category this shop sells. No args.",
  product_details:
    "One product in full: description, stock, and every option it comes in. Args: productId (an id from a search or from this conversation).",
  search_products:
    'The shop catalogue: price, stock, options and option ids of each match. Args: query (one to three words naming the product), categorySlug, minPrice, maxPrice, availability ("in-stock" | "out-of-stock"), sort ("relevance" | "price-asc" | "price-desc" | "newest" | "best-selling"), limit (1-8). Every argument is optional. Call it once per product when the customer names several.',
  store_info:
    "Delivery areas with their ids and charges, free-delivery offer, payment methods, and whether this shop verifies phone numbers. Read this for any question about delivery or payment, and before proposing an order. No args.",
  view_cart:
    "What this shopper currently has in their cart, with line ids and the subtotal. No args."
};

/* -------------------------------------------------------------------------- */
/*                                   Actions                                  */
/* -------------------------------------------------------------------------- */

/**
 * Everything the checkout form posts, except what a shopper cannot type into a
 * chat.
 *
 * Narrowed from `checkoutSchema` rather than rewritten, so the agent cannot
 * propose an order shaped differently from the one the checkout page posts.
 * What is dropped:
 *
 * - `submissionId` — identifies one proposal, and the service mints its own so
 *   a double-tapped Confirm cannot become two orders;
 * - `checkoutScope` — names the Direct Checkout basket, and the card the shopper
 *   approves is drawn from their cart;
 * - `loyaltyOptIn`, `loyaltyPoints`, `loyaltyToken` — a consent and a spend the
 *   shopper makes on the checkout page, never something a model ticks for them;
 * - `orderBumpProductId` — the checkout page's own tick-box offer, which belongs
 *   to that page and is priced by it;
 * - `verificationCode` — an SMS code the agent has no way to collect, and the
 *   reason a store that verifies numbers is handed to the checkout page instead;
 * - `paymentNote` — free text the model would be writing on the shopper's behalf.
 */
export const shoppingAgentOrderBodySchema = checkoutSchema
  .omit({
    checkoutScope: true,
    loyaltyOptIn: true,
    loyaltyPoints: true,
    loyaltyToken: true,
    orderBumpProductId: true,
    paymentNote: true,
    submissionId: true,
    verificationCode: true
  })
  /**
   * The one field that has to be relaxed, and why.
   *
   * `checkoutSchema` reads `email` from a form, where an untouched input still
   * posts `""` — so the key is always present there and the schema never had to
   * tolerate its absence. A chat has no empty input to post: a shopper who never
   * mentions an email address simply produces a body without the key, and under
   * the form's schema that is a hard parse failure, which would mean no Confirm
   * button on almost every order the agent proposes.
   *
   * The accepted *values* are unchanged — a real address, or nothing — and the
   * output is still `string | undefined`, so what reaches `createCheckoutOrder`
   * is exactly what the form would have sent for a shopper who left it blank.
   */
  .extend({
    email: z
      .union([z.email("Use a valid email address."), z.literal(""), z.null()])
      .optional()
      .transform((value) => (value ? value : undefined))
  });

export type ShoppingAgentOrderBody = z.infer<typeof shoppingAgentOrderBodySchema>;

/**
 * The three things a shopper may approve from the chat.
 *
 * Each is a button they already have somewhere on the storefront — add to cart,
 * remove a line, place the order — so the agent can reach nothing a shopper
 * could not reach themselves. Nothing runs until Confirm is pressed.
 */
export const shoppingAgentActionSchema = z.discriminatedUnion("type", [
  z.object({
    productId: productIdSchema,
    quantity: z.coerce.number().int().min(1).max(20).default(1),
    type: z.literal("add_to_cart"),
    variantId: z.string().trim().min(1).max(60).nullish()
  }),
  z.object({
    lineId: z.string().trim().min(1).max(140),
    type: z.literal("remove_from_cart")
  }),
  z.object({
    body: shoppingAgentOrderBodySchema,
    type: z.literal("place_order")
  })
]);

export type ShoppingAgentAction = z.infer<typeof shoppingAgentActionSchema>;
export type ShoppingAgentActionType = ShoppingAgentAction["type"];

/** How each action is introduced above the Confirm button. */
export const SHOPPING_AGENT_ACTION_LABELS: Record<ShoppingAgentActionType, string> = {
  add_to_cart: "Add to your cart",
  place_order: "Place your order",
  remove_from_cart: "Remove from your cart"
};

/**
 * Which of the three the shopper is being asked to approve, and how loudly.
 *
 * Placing an order spends money and dispatches a parcel; adding to a cart does
 * neither. The widget styles the confirmation card from this, so the one
 * irreversible button never looks like the two reversible ones.
 */
export const SHOPPING_AGENT_ACTION_WEIGHTS: Record<ShoppingAgentActionType, "high" | "low"> = {
  add_to_cart: "low",
  place_order: "high",
  remove_from_cart: "low"
};

/* -------------------------------------------------------------------------- */
/*                              The chat itself                               */
/* -------------------------------------------------------------------------- */

/**
 * One line of the conversation as the browser hands it back.
 *
 * `shown` and `note` are what the shopper can see and the sentence does not say:
 * the cards under it, in order, and what became of a proposal. Without them "add
 * the first one" points at nothing, and a line the shopper just confirmed is
 * offered to them again. Like the rest of the transcript they are context and
 * never authority — an id in here is re-read from this shop's catalogue before
 * it becomes a card or a button.
 */
export const shoppingAgentMessageSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  note: z.string().trim().max(2000).optional(),
  role: z.enum(["assistant", "user"]),
  shown: z
    .array(z.object({ id: productIdSchema, title: z.string().trim().max(300) }))
    .max(SHOPPING_AGENT_ROW_LIMIT)
    .optional()
});

export type ShoppingAgentMessage = z.infer<typeof shoppingAgentMessageSchema>;

export const shoppingAgentAskSchema = z.object({
  // Long enough that a name given before the address is still there when the
  // order is proposed.
  history: z.array(shoppingAgentMessageSchema).max(12).default([]),
  message: z
    .string()
    .trim()
    .min(1, "Tell me what you are looking for.")
    .max(600, "That is a long message — try asking in a sentence or two."),
  /** The product page the shopper is on, so "is this in stock" has a this. */
  productSlug: z.string().trim().min(1).max(200).optional().catch(undefined)
});

export type ShoppingAgentAskInput = z.input<typeof shoppingAgentAskSchema>;

/* -------------------------------------------------------------------------- */
/*                           What the widget renders                          */
/* -------------------------------------------------------------------------- */

/**
 * A product as the chat draws it.
 *
 * Built on the server from the catalogue row every time, never from the model's
 * output, so the price on the card is the price the cart will charge.
 */
export type ShoppingAgentProductCard = {
  available: boolean;
  /** "In stock", "Only 2 left", "Pre-order" — the storefront's own vocabulary. */
  availabilityLabel: string;
  categoryName: string | null;
  compareAtPrice: string | null;
  /** Storefront relative, so it resolves on a subdomain and a custom domain alike. */
  href: string;
  id: string;
  imageAlt: string;
  imageUrl: string | null;
  price: string;
  /** True when its options are priced differently and `price` is the lowest. */
  priceFrom: boolean;
  /** True when the shopper must choose an option before this can be added. */
  requiresVariantChoice: boolean;
  shortDescription: string | null;
  title: string;
};

export type ShoppingAgentComparison = {
  products: Array<{ href: string; id: string; title: string }>;
  /** One row per attribute, values positionally aligned with `products`. */
  rows: Array<{ label: string; values: string[] }>;
};

export type ShoppingAgentCartLine = {
  lineId: string;
  lineTotal: string;
  quantity: number;
  title: string;
};

export type ShoppingAgentCartView = {
  checkoutHref: string;
  itemCount: number;
  lines: ShoppingAgentCartLine[];
  subtotal: string;
};

/**
 * The order, once it exists.
 *
 * `paymentHref` is the payment link: the store's own order page, which already
 * carries the total, the method the shopper chose and — for bKash, Nagad or
 * Rocket — the seller's account number and instructions. Storefront relative for
 * the same reason every other link here is.
 */
export type ShoppingAgentOrderReceipt = {
  currency: string;
  orderNumber: string;
  paymentHref: string;
  paymentInstructions: string | null;
  paymentLabel: string;
  total: string;
};

export type ShoppingAgentActionPreview = {
  label: string;
  rows: Array<{ label: string; value: string }>;
  weight: "high" | "low";
};

/**
 * Which engine answered, always shown.
 *
 * `guided` is not a failure state: it is the deterministic shopping assistant
 * built from the shop's own search index, which is what a store with no provider
 * key gets, and it is labelled as not being AI rather than passed off as one.
 */
export type ShoppingAgentSource = "gemini" | "guided" | "openai";

export type ShoppingAgentReply = {
  /** A change awaiting the shopper's Confirm, or null. */
  action: ShoppingAgentAction | null;
  actionPreview: ShoppingAgentActionPreview | null;
  answer: string;
  comparison: ShoppingAgentComparison | null;
  followUps: string[];
  /** The checkout page, when that is where this has to be finished. */
  handoffHref: string | null;
  products: ShoppingAgentProductCard[];
  source: ShoppingAgentSource;
  /**
   * Identifies an order proposal, and is posted back with its Confirm. Pressing
   * it twice, or again after the connection dropped, finds the order the first
   * press made instead of buying the basket a second time.
   */
  submissionId: string | null;
  warnings: string[];
};

export type ShoppingAgentActionResult =
  | {
      cart: ShoppingAgentCartView | null;
      message: string;
      ok: true;
      order: ShoppingAgentOrderReceipt | null;
    }
  | {
      error: string;
      /** Where to finish by hand when the chat cannot. Storefront relative. */
      handoffHref: string | null;
      ok: false;
    };
