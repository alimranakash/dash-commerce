import { formatStorefrontMoney } from "../storefront/format";
import type {
  CatalogueLine,
  CatalogueSearchResult,
  listCatalogueCategories,
  readStoreInfo
} from "./shopping-agent-catalog";
import {
  classifyShoppingAgentMessage,
  readComparedQueries,
  readShoppingBudget,
  readShoppingQuery,
  readShownPosition,
  refersToOneProduct,
  type ShoppingAgentBudget,
  type ShoppingAgentIntent,
  type ShoppingAgentLanguage
} from "./shopping-agent-intent";
import { runShoppingAgentTool, type ShoppingAgentToolContext } from "./shopping-agent-tools";
import {
  SHOPPING_AGENT_ROW_DEFAULT,
  type ShoppingAgentAction,
  type ShoppingAgentCartView,
  type ShoppingAgentMessage
} from "./shopping-agent.schema";

/**
 * Shopping help with no model at all.
 *
 * This is what a shop on an entitled plan with no Gemini or OpenAI key of its own
 * gets, and it is deliberately not an error page. It is a natural-language front
 * end to the shop's own search index: the message is classified, a budget is read
 * out of it, the scaffolding words are stripped, and the result is the same
 * `search_products` call the model would have made — so a shopper who types
 * "৩০০০ টাকার নিচে হেডফোন" gets headphones under three thousand taka either way,
 * in the language they asked in.
 *
 * What it cannot do is hold a conversation. It reads two things from the one
 * before it: which products are on screen, so "add the first one" and "compare
 * these two" work, and what was last searched for, so "something cheaper" is
 * cheaper than that. Every reply it produces is labelled `guided` in the widget,
 * so a template answer is never passed off as AI.
 *
 * Nothing it offers as a next step may be something it cannot answer itself: a
 * button that leads to "I could not find sellers" is worse than no button.
 */

export type ShoppingAgentGuidance = {
  action: ShoppingAgentAction | null;
  answer: string;
  compareIds: string[];
  followUps: string[];
  /** Whether the next step is the checkout page. */
  openCheckout: boolean;
  productIds: string[];
};

export type ShoppingAgentGuidanceRequest = {
  /** The product page the shopper has open. */
  currentProduct: CatalogueLine | null;
  history: ShoppingAgentMessage[];
  language: ShoppingAgentLanguage;
  message: string;
};

type Guide = ShoppingAgentGuidanceRequest & {
  context: ShoppingAgentToolContext;
  money: (amount: number | string) => string;
  say: (english: string, bangla: string) => string;
  /** The products most recently put in front of the shopper, in order. */
  shown: Array<{ id: string; title: string }>;
};

export async function composeShoppingGuidance(
  context: ShoppingAgentToolContext,
  request: ShoppingAgentGuidanceRequest
): Promise<ShoppingAgentGuidance> {
  const guide: Guide = {
    ...request,
    context,
    money: (amount) => formatStorefrontMoney(amount, context.store.currency),
    say: (english, bangla) => (request.language === "bn" ? bangla : english),
    shown: [...request.history].reverse().find((message) => message.shown?.length)?.shown ?? []
  };
  const intent = classifyShoppingAgentMessage(request.message);

  switch (intent) {
    case "greeting":
      return guideGreeting(guide);
    case "yes":
      return guideToConfirm(guide);
    case "add":
      return guideToAdd(guide);
    case "delivery":
      return guideToDelivery(guide);
    case "cart":
    case "checkout":
      return guideToCart(guide, intent);
    case "categories":
      return guideToCategories(guide);
    case "compare":
      return guideToCompare(guide);
    default:
      return guideToProducts(guide, intent);
  }
}

function guidance(answer: string, rest: Partial<ShoppingAgentGuidance> = {}) {
  return {
    action: null,
    compareIds: [],
    followUps: [],
    openCheckout: false,
    productIds: [],
    ...rest,
    answer
  } satisfies ShoppingAgentGuidance;
}

function openingChips({ say }: Guide) {
  return [
    say("What do you sell?", "আপনারা কী কী বিক্রি করেন?"),
    say("Show me your best sellers", "বেশি বিক্রি হওয়া পণ্য দেখান"),
    say("What is the delivery charge?", "ডেলিভারি চার্জ কত?")
  ];
}

function guideGreeting(guide: Guide) {
  return guidance(
    guide.say(
      `Hello! Welcome to ${guide.context.store.name}. Tell me what you are looking for and roughly what you would like to spend.`,
      `স্বাগতম! ${guide.context.store.name}-এ কী খুঁজছেন আর বাজেট কত, বলুন। আমি খুঁজে দিচ্ছি।`
    ),
    { followUps: openingChips(guide) }
  );
}

/** "Yes", which only the button can act on. */
function guideToConfirm(guide: Guide) {
  const last = guide.history[guide.history.length - 1];

  return last?.note
    ? guidance(
        guide.say(
          "Press Confirm on the card above and it is done.",
          "উপরের কার্ডে Confirm চাপুন, তাহলেই হয়ে যাবে।"
        )
      )
    : guidance(
        guide.say(
          "Tell me which product you would like and I will find it.",
          "কোন পণ্যটি চান বলুন, খুঁজে দিচ্ছি।"
        ),
        { followUps: openingChips(guide) }
      );
}

/**
 * "Add X to my cart", as a proposal for the shopper to confirm.
 *
 * Which product is settled from what they can see before anything is searched
 * for: a name or a position on screen, then the page they are on, then the words.
 */
async function guideToAdd(guide: Guide) {
  const { context, message, say, shown } = guide;
  const text = message.toLowerCase();
  const position = readShownPosition(message, shown.length);
  const pointedAt =
    shown.find((product) => text.includes(product.title.toLowerCase())) ??
    (position === null ? undefined : shown[position]);
  const query = readShoppingQuery(message);
  let product: CatalogueLine | null = null;

  if (pointedAt) {
    product = await readProduct(context, pointedAt.id);
  } else if (guide.currentProduct && (!query || refersToOneProduct(message))) {
    product = guide.currentProduct;
  } else if (query) {
    product = (await search(context, { limit: 1, query })).products[0] ?? null;
  }

  if (!product) {
    return guidance(
      say(
        "Which product should I add? Tell me its name, or press Add to cart on one you like.",
        "কোন পণ্যটি কার্টে যোগ করব? নাম বলুন, অথবা পছন্দের পণ্যের নিচে Add to cart চাপুন।"
      ),
      { followUps: openingChips(guide).slice(0, 2) }
    );
  }

  const variants = product.variants ?? [];

  if (variants.length === 0) {
    return guidance(
      say(
        `Shall I add ${product.title} to your cart? Press Confirm.`,
        `${product.title} কার্টে যোগ করব? তাহলে Confirm চাপুন।`
      ),
      { action: { productId: product.id, quantity: 1, type: "add_to_cart" } }
    );
  }

  const asked = wordsOf(text);
  const chosen = variants.filter((variant) =>
    wordsOf(variant.title.toLowerCase()).every((word) => asked.includes(word))
  );
  const variant = chosen.length === 1 ? chosen[0] : undefined;

  if (variant) {
    return guidance(
      say(
        `Shall I add ${product.title} (${variant.title}) to your cart? Press Confirm.`,
        `${product.title} (${variant.title}) কার্টে যোগ করব? তাহলে Confirm চাপুন।`
      ),
      {
        action: {
          productId: product.id,
          quantity: 1,
          type: "add_to_cart",
          variantId: variant.id
        }
      }
    );
  }

  const title = product.title;

  return guidance(
    say(
      `${title} comes in ${product.options}. Which one would you like?`,
      `${title} পাওয়া যায়: ${product.options}। কোনটি নেবেন?`
    ),
    {
      followUps: chips(
        variants
          .filter((entry) => entry.inStock)
          .map((entry) =>
            say(`Add ${title} ${entry.title} to my cart`, `${title} ${entry.title} কার্টে যোগ করুন`)
          )
      ),
      productIds: [product.id]
    }
  );
}

/** What delivery costs and how to pay, from the rates and methods checkout uses. */
async function guideToDelivery({ context, money, say }: Guide) {
  const observation = await runShoppingAgentTool(context, "store_info", {});
  const info = observation.result as Awaited<ReturnType<typeof readStoreInfo>> | undefined;

  if (!info || info.shippingRates.length === 0) {
    return guidance(
      say(
        "The delivery charge and the ways to pay are shown on the checkout page.",
        "ডেলিভারি চার্জ আর পেমেন্টের উপায় চেকআউট পেজে দেখানো হয়।"
      ),
      { openCheckout: true }
    );
  }

  const rates = info.shippingRates.map((rate) => `${rate.name} ${money(rate.amount)}`);
  const methods = info.paymentMethods.map((method) => method.name);
  const free = info.freeDelivery;
  const where = !free || free.areas === "everywhere" ? null : joinWords([...free.areas], "and");

  return guidance(
    [
      say(`Delivery charge: ${rates.join(", ")}.`, `ডেলিভারি চার্জ: ${rates.join(", ")}।`),
      free && typeof free.onOrdersFrom === "number"
        ? say(
            `Delivery is free on orders from ${money(free.onOrdersFrom)}${where ? ` in ${where}` : ""}.`,
            `${money(free.onOrdersFrom)} বা তার বেশি অর্ডারে ডেলিভারি ফ্রি${where ? ` (${where})` : ""}।`
          )
        : "",
      methods.length
        ? say(
            `You can pay with ${joinWords(methods, "or")}.`,
            `পেমেন্ট করা যাবে: ${methods.join(", ")}।`
          )
        : ""
    ]
      .filter(Boolean)
      .join(" "),
    {
      followUps: [
        say("What is in my cart?", "আমার কার্টে কী আছে?"),
        say("Show me your best sellers", "বেশি বিক্রি হওয়া পণ্য দেখান")
      ]
    }
  );
}

/**
 * The shopper's own basket, and the button that finishes the job.
 *
 * `checkout` lands here too: somebody ready to order wants the checkout page, and
 * one with nothing in the cart wants to hear that first.
 */
async function guideToCart(guide: Guide, intent: "cart" | "checkout") {
  const { context, money, say } = guide;
  const observation = await runShoppingAgentTool(context, "view_cart", {});
  const cart = observation.result as ShoppingAgentCartView | undefined;

  if (!cart || cart.itemCount === 0) {
    return guidance(
      intent === "checkout"
        ? say(
            "Your cart is empty, so there is nothing to order yet. Tell me what you want and I will find it.",
            "আপনার কার্ট এখন খালি, তাই আগে পণ্য যোগ করতে হবে। কী চান বলুন, খুঁজে দিচ্ছি।"
          )
        : say(
            "Your cart is empty at the moment. Tell me what you are looking for and I will find it in the shop.",
            "আপনার কার্ট এখন খালি। কী খুঁজছেন বলুন, খুঁজে দিচ্ছি।"
          ),
      { followUps: openingChips(guide).slice(0, 2) }
    );
  }

  const lines = cart.lines.map((line) => `${line.quantity} × ${line.title}`).join(", ");

  return guidance(
    say(
      `In your cart: ${lines}. That is ${money(cart.subtotal)} before delivery. Open checkout to choose a delivery area and a payment method.`,
      `আপনার কার্টে আছে: ${lines}। ডেলিভারি ছাড়া মোট ${money(cart.subtotal)}। ডেলিভারির এলাকা আর পেমেন্ট বেছে নিতে চেকআউট খুলুন।`
    ),
    {
      followUps: [
        say("What is the delivery charge?", "ডেলিভারি চার্জ কত?"),
        say("What do you sell?", "আপনারা কী কী বিক্রি করেন?")
      ],
      openCheckout: true
    }
  );
}

async function guideToCategories(guide: Guide) {
  const { context, say } = guide;
  const observation = await runShoppingAgentTool(context, "list_categories", {});
  const data = observation.result as
    | Awaited<ReturnType<typeof listCatalogueCategories>>
    | undefined;
  const names = (data?.categories ?? []).slice(0, 8).map((category) => category.name);

  if (names.length === 0) {
    return guideToProducts(guide, "popular");
  }

  return guidance(
    say(
      `This shop sells ${joinWords(names, "and")}. Tell me which one you want and roughly what you would like to spend.`,
      `এখানে পাবেন: ${names.join(", ")}। কোনটি চান আর বাজেট কত, বলুন।`
    ),
    { followUps: chips(names.map((name) => say(`Show me ${name}`, `${name} দেখান`))) }
  );
}

/** Two products side by side: the two named, or the first two on screen. */
async function guideToCompare(guide: Guide) {
  const { context, message, say, shown } = guide;
  const named = await Promise.all(
    readComparedQueries(message).map(async (query) => {
      const { products } = await search(context, { limit: 1, query });

      return products[0]?.id;
    })
  );
  let compareIds = [...new Set(named.filter((id) => id !== undefined))];
  const query = readShoppingQuery(message);

  if (compareIds.length < 2 && !query) {
    compareIds = shown.slice(0, 2).map((product) => product.id);
  }

  if (compareIds.length < 2 && query) {
    const { products } = await search(context, { limit: 2, query });

    compareIds = products.map((product) => product.id);
  }

  if (compareIds.length < 2) {
    return guidance(
      say(
        "Tell me the names of the two products you are choosing between and I will put them side by side.",
        "কোন দুটি পণ্যের তুলনা চান, নাম বলুন। পাশাপাশি দেখিয়ে দিচ্ছি।"
      ),
      { followUps: openingChips(guide).slice(0, 2) }
    );
  }

  return guidance(say("Here they are side by side.", "পাশাপাশি দেখুন।"), {
    compareIds,
    productIds: compareIds
  });
}

const SORT_FOR_INTENT = {
  browse: "relevance",
  cheapest: "price-asc",
  newest: "newest",
  popular: "best-selling"
} as const;

type BrowseIntent = Extract<ShoppingAgentIntent, keyof typeof SORT_FOR_INTENT>;

/**
 * The search itself.
 *
 * A search that finds nothing still shows something, because an empty answer is
 * where a shopper leaves, and says plainly that it is not what they asked for.
 */
async function guideToProducts(guide: Guide, intent: BrowseIntent) {
  const { context, currentProduct, history, message, say } = guide;
  const budget = readShoppingBudget(message);
  const hasBudget = budget.maxPrice !== undefined || budget.minPrice !== undefined;
  const query = readShoppingQuery(message);

  if (intent === "browse" && currentProduct && !hasBudget && refersToOneProduct(message)) {
    return describeProduct(guide, currentProduct);
  }

  // "Something cheaper" means cheaper than what they were just looking at, unless
  // the shop turned out not to sell that.
  const earlier = !query && intent === "cheapest" ? lastQuery(history) : "";

  if (earlier) {
    const cheaper = await search(context, {
      ...budget,
      limit: SHOPPING_AGENT_ROW_DEFAULT,
      query: earlier,
      sort: "price-asc"
    });

    if (cheaper.products.length > 0) {
      return describeResults(guide, cheaper, { budget, intent, query: earlier });
    }
  }

  const found = await search(context, {
    ...budget,
    limit: SHOPPING_AGENT_ROW_DEFAULT,
    ...(query ? { query } : {}),
    sort: !query && intent === "browse" && !hasBudget ? "best-selling" : SORT_FOR_INTENT[intent]
  });

  if (found.products.length > 0) {
    return describeResults(guide, found, { budget, intent, query });
  }

  const others = found.otherProducts ?? [];
  const followUps = [
    say("What do you sell?", "আপনারা কী কী বিক্রি করেন?"),
    say("Show me your cheapest items", "সবচেয়ে কম দামের পণ্য দেখান")
  ];

  if (others.length === 0) {
    return guidance(
      say(
        "I could not find that in this shop. Try describing it another way.",
        "এই দোকানে সেটি পেলাম না। অন্যভাবে বলে দেখুন।"
      ),
      { followUps }
    );
  }

  const productIds = others.map((product) => product.id);

  return guidance(
    found.otherProductsAre === "same-kind"
      ? say(
          `I found no ${query || "products"}${budgetWords(guide, budget)}. These are the closest the shop has.`,
          `${budgetWords(guide, budget)}${query ? `“${query}”` : "কোনো পণ্য"} পাওয়া যায়নি। কাছাকাছি যা আছে, দেখুন।`
        )
      : say(
          `I could not find ${query || "that"} in this shop. Here is what people are buying instead.`,
          `এই দোকানে ${query ? `“${query}”` : "সেটি"} পাওয়া যায়নি। এগুলো এখানে বেশি বিক্রি হয়।`
        ),
    { followUps, productIds }
  );
}

function describeResults(
  guide: Guide,
  found: CatalogueSearchResult,
  asked: { budget: ShoppingAgentBudget; intent: BrowseIntent; query: string }
) {
  return guidance(describeFound(guide, found, asked), {
    followUps: followUpsFor(guide, found.products),
    productIds: found.products.map((product) => product.id)
  });
}

function describeProduct(guide: Guide, product: CatalogueLine) {
  const { money, say } = guide;
  const options =
    product.options === "none"
      ? ""
      : say(` It comes in ${product.options}.`, ` ${product.options}।`);

  return guidance(
    say(
      `${product.title} is ${money(product.price)}: ${product.availability.toLowerCase()}.${options}`,
      `${product.title}: দাম ${money(product.price)}, ${product.availability}।${options}`
    ),
    { followUps: followUpsFor(guide, [product]), productIds: [product.id] }
  );
}

/** The last thing this shopper searched for, skipping messages that named nothing. */
function lastQuery(history: ShoppingAgentMessage[]) {
  for (const message of [...history].reverse()) {
    if (message.role !== "user") {
      continue;
    }

    const intent = classifyShoppingAgentMessage(message.content);
    const query = intent in SORT_FOR_INTENT ? readShoppingQuery(message.content) : "";

    if (query) {
      return query;
    }
  }

  return "";
}

async function search(
  context: ShoppingAgentToolContext,
  args: Record<string, unknown>
): Promise<CatalogueSearchResult> {
  const observation = await runShoppingAgentTool(context, "search_products", args);

  return (observation.result as CatalogueSearchResult | undefined) ?? { matched: 0, products: [] };
}

async function readProduct(context: ShoppingAgentToolContext, productId: string) {
  const observation = await runShoppingAgentTool(context, "product_details", { productId });

  return (observation.result as CatalogueLine | null | undefined) ?? null;
}

/**
 * The sentence above the cards.
 *
 * Deliberately says what was searched for rather than describing the products
 * again — the cards underneath carry the price, the stock and the picture, and
 * repeating them in prose is how a template answer starts sounding like filler.
 */
function describeFound(
  guide: Guide,
  found: CatalogueSearchResult,
  params: { budget: ShoppingAgentBudget; intent: BrowseIntent; query: string }
) {
  const { money, say } = guide;
  const { budget, intent, query } = params;
  const { matched, products } = found;
  const first = products[0];
  const range = budgetWords(guide, budget);
  const forWhat = query ? say(` for ${query}`, `“${query}” খুঁজে `) : "";

  if (intent === "cheapest" && first) {
    return say(
      `The lowest priced${forWhat}${range} is ${first.title} at ${money(first.price)}.`,
      `${forWhat}${range}সবচেয়ে কম দামের পণ্য ${first.title}, ${money(first.price)}।`
    );
  }

  if (!query && !range) {
    return intent === "newest"
      ? say("These are the newest in the shop.", "নতুন আসা পণ্যগুলো দেখুন।")
      : say("These are the shop's best sellers.", "এখানে এগুলো বেশি বিক্রি হয়।");
  }

  const more =
    matched > products.length
      ? say(
          ` Here are the first ${products.length}.`,
          ` প্রথম ${banglaDigits(products.length)}টি দেখুন।`
        )
      : "";

  return say(
    `I found ${matched} ${matched === 1 ? "product" : "products"}${forWhat}${range}.${more}`,
    `${forWhat}${range}${banglaDigits(matched)}টি পণ্য পেয়েছি।${more}`
  );
}

/** " under ৳2,000" after an English sentence's noun, "৳2,000-এর মধ্যে " before a Bangla one's. */
function budgetWords({ money, say }: Guide, { maxPrice, minPrice }: ShoppingAgentBudget) {
  if (maxPrice !== undefined && minPrice !== undefined) {
    return say(
      ` between ${money(minPrice)} and ${money(maxPrice)}`,
      `${money(minPrice)} থেকে ${money(maxPrice)}-এর মধ্যে `
    );
  }

  if (maxPrice !== undefined) {
    return say(` under ${money(maxPrice)}`, `${money(maxPrice)}-এর মধ্যে `);
  }

  return minPrice === undefined
    ? ""
    : say(` above ${money(minPrice)}`, `${money(minPrice)}-এর উপরে `);
}

function followUpsFor({ say }: Guide, products: CatalogueLine[]) {
  const first = products.find((product) => product.availability !== "Out of stock");

  return chips([
    say("Show me something cheaper", "আরও কম দামে দেখান"),
    ...(first ? [say(`Add ${first.title} to my cart`, `${first.title} কার্টে যোগ করুন`)] : []),
    ...(products.length > 1 ? [say("Compare the first two", "প্রথম দুটির তুলনা করুন")] : []),
    say("What is the delivery charge?", "ডেলিভারি চার্জ কত?")
  ]);
}

/** Three that fit on a button. A shortened title would not be found again. */
function chips(values: string[]) {
  return values.filter((value) => value.length <= 70).slice(0, 3);
}

function wordsOf(text: string) {
  return text.split(/[^\p{L}\p{N}\p{M}\u200c\u200d]+/u).filter(Boolean);
}

function banglaDigits(value: number) {
  return String(value).replace(/\d/g, (digit) => "০১২৩৪৫৬৭৮৯"[Number(digit)] ?? digit);
}

function joinWords(values: string[], word: "and" | "or") {
  if (values.length <= 1) {
    return values[0] ?? "";
  }

  return `${values.slice(0, -1).join(", ")} ${word} ${values[values.length - 1]}`;
}
