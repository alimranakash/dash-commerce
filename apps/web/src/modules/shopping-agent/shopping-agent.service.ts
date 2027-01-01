import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import {
  AiProviderError,
  parseJsonObject,
  requestGeminiCompletion,
  requestOpenAiCompletion
} from "../ai-provider/ai-provider-client";
import { AI_PROVIDER_META } from "../ai-provider/ai-provider.schema";
import {
  isShoppingAgentEnabled,
  resolveAiProvider,
  type ResolvedAiProvider
} from "../ai-provider/ai-provider.service";
import { consumeAiApiToken } from "../ai/ai-rate-limit";
import { hasPlanFeature } from "../billing/subscription-limits";
import { addToCart, getCart, removeCartItem } from "../cart/cart.service";
import { completeCheckoutOrder } from "../checkout/checkout-completion";
import { CheckoutError } from "../checkout/checkout-failure";
import { quoteCheckoutDiscounts } from "../checkout/checkout-quote";
import { isCheckoutPhoneOtpRequired } from "../checkout/checkout-verification.service";
import { createCheckoutOrder } from "../checkout/checkout.service";
import { resolveShippingCharge } from "../free-shipping/free-shipping.render";
import { cartEarnsFreeShipping, getFreeShippingRule } from "../free-shipping/free-shipping.service";
import { getEnabledPaymentMethods, isManualPaymentType } from "../payments/payment.service";
import { getEnabledShippingRates } from "../shipping/shipping.service";
import { findUnsupportedFigures } from "../store-copilot/store-copilot-prompt";
import { formatStorefrontMoney } from "../storefront/format";
import {
  compareProducts,
  findPublicProduct,
  findPublicProducts,
  listCatalogueCategories,
  readCartView,
  readCurrentProduct,
  readVariants,
  toProductCard,
  variantInStock
} from "./shopping-agent-catalog";
import { composeShoppingGuidance, type ShoppingAgentGuidanceRequest } from "./shopping-agent-guide";
import {
  readShoppingQuery,
  shopperLanguage,
  type ShoppingAgentLanguage
} from "./shopping-agent-intent";
import {
  buildShoppingAgentAnswerPrompt,
  buildShoppingAgentPlanPrompt,
  buildShoppingAgentSystemPrompt,
  readShoppingAgentAnswer,
  readShoppingAgentPlan
} from "./shopping-agent-prompt";
import {
  runShoppingAgentTool,
  type ShoppingAgentObservation,
  type ShoppingAgentToolContext
} from "./shopping-agent-tools";
import {
  SHOPPING_AGENT_ACTION_LABELS,
  SHOPPING_AGENT_ACTION_WEIGHTS,
  shoppingAgentAskSchema,
  type ShoppingAgentAction,
  type ShoppingAgentActionPreview,
  type ShoppingAgentActionResult,
  type ShoppingAgentAskInput,
  type ShoppingAgentOrderBody,
  type ShoppingAgentProductCard,
  type ShoppingAgentReply,
  type ShoppingAgentSource
} from "./shopping-agent.schema";

/**
 * The AI Shopping Agent.
 *
 * One turn is: decide what to look up, look it up through the storefront's own
 * read layer, and answer from what came back. The model never touches the
 * database, never sees a private column, and never buys anything — it names
 * tools from a closed enum and, at most, *proposes* one change that the shopper
 * executes with a button.
 *
 * ## The whole shopping flow, on the shop's own machinery
 *
 * Search and recommend run through `storefront/resolver.ts`, so the agent can
 * only surface a product the shop already sells publicly. Add-to-cart runs
 * through `cart.service.ts`, so the line lands in the same signed cookie the
 * header counts and the cart page prices. Placing the order runs through
 * `createCheckoutOrder` — the identical function `app/api/checkout/route.ts`
 * calls — so stock decrements, coupon claims, bundle pricing, the blocklist, the
 * plan's order limit, fraud scoring, the abandoned-cart snapshot and the
 * one-submission-one-order guarantee all apply exactly as they do to the form.
 * The payment link handed back is the store's own order page, which is where the
 * bKash, Nagad or Rocket instructions already live.
 *
 * There is no second commerce path here. Every write in this file is a call into
 * a service the storefront already calls.
 *
 * ## Which engine answers
 *
 * 1. The shop's **own Gemini or OpenAI key**, set in StoreIM AI > Settings — the
 *    same credential the Store Copilot and the Product Content Studio use,
 *    resolved by the same `resolveAiProvider`, still the only function in the
 *    codebase that decrypts it.
 * 2. The **guided assistant**, which searches the same catalogue and recommends
 *    the same products without a model.
 *
 * No platform-side model, for the same reason as the copilot: this feature
 * spends the merchant's own credential or nothing at all.
 *
 * ## Who may switch it on
 *
 * Two gates, and both have to pass. The **entitlement** is the plan's, and a
 * provider key of the shop's own is not a way around it. The **switch** is
 * the merchant's: this agent talks to their customers in their shop's name and
 * spends their API allowance on public traffic, so it is off until they turn it
 * on, and turning it off takes it off the storefront immediately.
 */

/** Two provider calls per turn at most, so the bucket is charged for both. */
const TURN_COST = 2;

/**
 * The shop pays for this out of its own API allowance, and the callers are the
 * public. So the store's bucket is charged as well as the shopper's: one
 * enthusiastic visitor cannot spend the whole month's budget, and one shop's
 * traffic cannot crowd out another's on the same instance.
 */
const STORE_BUCKET_COST = 1;

export type ShoppingAgentCapability = {
  /** True when the merchant has switched the agent on for their storefront. */
  enabled: boolean;
  /** The provider label for the badge, or null when it runs guided. */
  providerLabel: string | null;
  /** False unless the plan grants `ai_shopping_agent`, whatever the switch says. */
  entitled: boolean;
};

/**
 * Whether this shop should render the widget at all.
 *
 * Read on the storefront layout, and re-resolved inside `askShoppingAgent`
 * rather than trusted from a prop — a shop that switched the agent off, or lost
 * its plan, must not keep answering through a browser tab that was already open.
 *
 * **The plan is the only thing that grants this.** A store's own Gemini or
 * OpenAI key decides *who writes the replies*, never *whether there is an
 * assistant to write them* — a key is not a way around the tier a feature is
 * sold at. `getStoreCopilotCapability` and `canGenerateProductContent` draw the
 * same line, so all three StoreIM AI surfaces answer the entitlement question
 * the one way: the plan, and nothing else.
 */
export async function getShoppingAgentCapability(
  storeId: string
): Promise<ShoppingAgentCapability> {
  const [provider, entitled, enabled] = await Promise.all([
    resolveAiProvider(storeId),
    hasPlanFeature(storeId, "ai_shopping_agent"),
    isShoppingAgentEnabled(storeId)
  ]);

  return {
    enabled,
    entitled,
    providerLabel: provider ? AI_PROVIDER_META[provider.provider].label : null
  };
}

export type ShoppingAgentStore = {
  currency: string;
  id: string;
  name: string;
  slug: string;
};

export async function askShoppingAgent(params: {
  basePath: string;
  clientIp: string | null;
  input: ShoppingAgentAskInput;
  store: ShoppingAgentStore;
}): Promise<ShoppingAgentReply> {
  const { basePath, clientIp, input, store } = params;
  const data = shoppingAgentAskSchema.parse(input);
  const context: ShoppingAgentToolContext = { basePath, store };
  const language = shopperLanguage(
    data.message,
    data.history.filter((entry) => entry.role === "user").map((entry) => entry.content)
  );
  const say = sayIn(language);
  const capability = await getShoppingAgentCapability(store.id);

  // Re-checked here rather than trusted from the page, so both gates hold for
  // anything that can reach the server action.
  if (!capability.enabled || !capability.entitled) {
    return emptyReply(
      say(
        "The shopping assistant is not available on this shop right now. You can still search the catalogue from the menu above.",
        "শপিং অ্যাসিস্ট্যান্ট এই মুহূর্তে বন্ধ আছে। উপরের মেনু থেকে পণ্য খুঁজতে পারবেন।"
      ),
      "guided"
    );
  }

  const shopperThrottle = consumeAiApiToken(
    `shopping-agent:ip:${clientIp ?? "unknown"}`,
    TURN_COST
  );
  const storeThrottle = consumeAiApiToken(`shopping-agent:store:${store.id}`, STORE_BUCKET_COST);

  if (!shopperThrottle.allowed || !storeThrottle.allowed) {
    const retryAfter = Math.max(shopperThrottle.retryAfterSeconds, storeThrottle.retryAfterSeconds);

    return emptyReply(
      say(
        `That is a lot of questions at once. Try again in about ${retryAfter} ${retryAfter === 1 ? "second" : "seconds"}.`,
        "একসাথে অনেক প্রশ্ন হয়ে গেছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।"
      ),
      "guided"
    );
  }

  const [currentProduct, provider] = await Promise.all([
    readCurrentProduct(store.id, data.productSlug),
    resolveAiProvider(store.id)
  ]);
  const request: ShoppingAgentGuidanceRequest = {
    currentProduct,
    history: data.history,
    language,
    message: data.message
  };

  // Not a warning on every reply: the panel already says it searches this
  // catalogue, and a shopper has no use for which engine the shop has not set up.
  if (!provider) {
    return guidedReply(context, request, []);
  }

  try {
    return await answerWithProvider({ context, provider, request });
  } catch (error) {
    // The provider's own sentence names the key, the model or the quota — none
    // of which means anything to a shopper — so unlike the merchant-facing
    // copilot, what they are told is that the assistant is running on the
    // catalogue. The detail belongs in the server log, and it is written as one
    // readable line rather than a stack trace because the question it has to
    // answer is "why did my assistant stop writing?", and the answer is always
    // in that sentence: a rejected key, an unknown model, a rate limit, a
    // provider outage, a request that ran past the timeout, or a host that could
    // not be reached at all.
    console.error(
      `[shopping-agent] ${AI_PROVIDER_META[provider.provider].label} did not answer, so the shopper got the catalogue instead — ${describeProviderFailure(error)}`
    );

    return guidedReply(context, request, [
      error instanceof AiProviderError && error.retryable
        ? say(
            "The assistant is busy, so this answer came straight from the shop's catalogue.",
            "অ্যাসিস্ট্যান্ট ব্যস্ত, তাই উত্তরটি সরাসরি দোকানের তালিকা থেকে দেওয়া হলো।"
          )
        : straightFromCatalogue(language)
    ]);
  }
}

function sayIn(language: ShoppingAgentLanguage) {
  return (english: string, bangla: string) => (language === "bn" ? bangla : english);
}

function straightFromCatalogue(language: ShoppingAgentLanguage) {
  return sayIn(language)(
    "This answer came straight from the shop's catalogue.",
    "উত্তরটি সরাসরি দোকানের তালিকা থেকে দেওয়া হলো।"
  );
}

/**
 * Which of the two provider calls failed, kept on the error for the log.
 *
 * The distinction is the first thing worth knowing when one starts failing: the
 * planning call sends a couple of sentences, while the answering call sends the
 * catalogue rows that came back, so a failure on the second and not the first
 * points at the size of the payload or the time it took, and a failure on both
 * points at the key or the network.
 *
 * Log-only. The shopper's wording is decided by `retryable`, not by this string,
 * and the other two AI surfaces share `AiProviderError` untouched.
 */
async function inPhase<T>(phase: "answer" | "plan", run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AiProviderError) {
      throw new AiProviderError(`on the ${phase} call: ${error.message}`, error.retryable);
    }

    throw error;
  }
}

function describeProviderFailure(error: unknown) {
  if (error instanceof AiProviderError) {
    return error.retryable ? `${error.message} (worth retrying)` : error.message;
  }

  return error instanceof Error ? error.message : String(error);
}

async function answerWithProvider(params: {
  context: ShoppingAgentToolContext;
  provider: ResolvedAiProvider;
  request: ShoppingAgentGuidanceRequest;
}): Promise<ShoppingAgentReply> {
  const { context, provider, request } = params;
  const { currentProduct, history, language, message: question } = request;
  const say = sayIn(language);
  // The cart on every turn, in both prompts. A shopper mid-purchase asks "and how
  // much is delivery on that" about the cart, not about the last thing searched
  // for, and a model that cannot see the basket answers a different question.
  const [cartSummary, { categories }] = await Promise.all([
    describeCartForPrompt(context),
    listCatalogueCategories(context.store.id)
  ]);
  const system = buildShoppingAgentSystemPrompt({
    categories: categories.map((category) => category.name),
    currency: context.store.currency,
    storeName: context.store.name
  });
  const confirmThis = say(
    "Check this and press Confirm if it looks right.",
    "দেখে নিন, ঠিক থাকলে Confirm চাপুন।"
  );
  const turn = { cartSummary, currentProduct, history, language, question };
  const call = provider.provider === "gemini" ? requestGeminiCompletion : requestOpenAiCompletion;
  const source: ShoppingAgentSource = provider.provider;

  const planText = await inPhase("plan", () =>
    call({
      apiKey: provider.apiKey,
      model: provider.model,
      system,
      user: buildShoppingAgentPlanPrompt(turn)
    })
  );
  const planJson = parseJsonObject(planText);

  if (!planJson) {
    return guidedReply(context, request, [straightFromCatalogue(language)]);
  }

  const plan = readShoppingAgentPlan(planJson);

  // A proposal made before anything was read is still a proposal — the shopper
  // confirms it, and `finalise` has already re-read the product from this shop's
  // own catalogue before the button exists.
  // "Add the black one in M" names an option the model can only see by reading the
  // product, and the conversation carries products without their options.
  if (
    plan.tools.length === 0 &&
    plan.action?.type === "add_to_cart" &&
    (await needsOption(context, plan.action))
  ) {
    plan.tools.push({ args: { productId: plan.action.productId }, tool: "product_details" });
  }

  if (plan.tools.length === 0 && (plan.action || plan.reply)) {
    return finalise({
      action: plan.action,
      answer: plan.reply ?? confirmThis,
      compareIds: [],
      context,
      followUps: [],
      language,
      openCheckout: plan.openCheckout,
      productIds: [],
      source,
      warnings: [
        ...rejectedProposalWarning(plan.rejected, language),
        ...unsupportedFigureWarning(plan.reply ?? "", [turn], language)
      ]
    });
  }

  // A plan that asked for nothing usable still gets the shopper's own words
  // searched, rather than a shelf that has nothing to do with them.
  const observations: ShoppingAgentObservation[] = await Promise.all(
    plan.tools.length
      ? plan.tools.map((entry) => runShoppingAgentTool(context, entry.tool, entry.args))
      : [runShoppingAgentTool(context, "search_products", { query: readShoppingQuery(question) })]
  );

  const answerText = await inPhase("answer", () =>
    call({
      apiKey: provider.apiKey,
      model: provider.model,
      system,
      user: buildShoppingAgentAnswerPrompt({ ...turn, observations })
    })
  );
  const answerJson = parseJsonObject(answerText);
  const answer = answerJson ? readShoppingAgentAnswer(answerJson) : null;

  if (!answer) {
    return guidedReply(context, request, [straightFromCatalogue(language)]);
  }

  return finalise({
    action: answer.action,
    answer: answer.answer ?? confirmThis,
    compareIds: answer.compareIds,
    context,
    followUps: answer.followUps,
    language,
    openCheckout: answer.openCheckout,
    productIds: answer.productIds,
    source,
    warnings: [
      ...(observations.some((observation) => observation.error)
        ? [
            say(
              "Part of the catalogue could not be read just then, so it is not in this answer.",
              "তালিকার কিছু অংশ এই মুহূর্তে পড়া যায়নি, তাই উত্তরে তা নেই।"
            )
          ]
        : []),
      ...rejectedProposalWarning(answer.rejected, language),
      ...unsupportedFigureWarning(answer.answer ?? "", [turn, observations], language)
    ]
  });
}

async function needsOption(
  context: ShoppingAgentToolContext,
  action: Extract<ShoppingAgentAction, { type: "add_to_cart" }>
) {
  const variants = (await readVariants(context.store.id, [{ id: action.productId }])).get(
    action.productId
  );

  return Boolean(variants) && !variants?.some((variant) => variant.id === action.variantId);
}

/** What each order field is called to a shopper who has not given it yet. */
const ORDER_FIELD_NAMES: Record<string, [english: string, bangla: string]> = {
  addressLine1: ["your full address", "পুরো ঠিকানা"],
  district: ["your district", "জেলা"],
  email: ["a valid email address", "সঠিক ইমেইল"],
  name: ["your name", "নাম"],
  paymentMethod: ["a payment method", "পেমেন্টের উপায়"],
  phone: ["your phone number", "ফোন নম্বর"],
  shippingRateId: ["the delivery area", "ডেলিভারির এলাকা"]
};

/**
 * Said out loud when the model announced a change that cannot be offered.
 *
 * Its sentence tells the shopper to press Confirm, and dropping the proposal in
 * silence left them looking for a button that was not there.
 */
function rejectedProposalWarning(rejected: string[] | null, language: ShoppingAgentLanguage) {
  if (!rejected) {
    return [];
  }

  const say = sayIn(language);
  const missing = rejected.flatMap((field) => {
    const names = ORDER_FIELD_NAMES[field];

    return names ? [say(...names)] : [];
  });

  return [
    missing.length
      ? say(
          `Nothing has been ordered yet. I still need ${missing.join(", ")}.`,
          `এখনো কোনো অর্ডার হয়নি। আরও লাগবে: ${missing.join(", ")}।`
        )
      : say(
          "I could not offer that as a button. You can do it from the product or cart page.",
          "এটি এখান থেকে করা গেল না। পণ্যের পেজ বা কার্ট পেজ থেকে করতে পারবেন।"
        )
  ];
}

/** A figure in the reply that was in nothing the model was given. */
function unsupportedFigureWarning(
  answer: string,
  given: unknown[],
  language: ShoppingAgentLanguage
) {
  return findUnsupportedFigures(answer, given).length
    ? [
        sayIn(language)(
          "Please go by the price on the product page, not the figure in this message.",
          "এই মেসেজের সংখ্যা নয়, পণ্যের পেজে দেওয়া দামটিই সঠিক ধরবেন।"
        )
      ]
    : [];
}

async function guidedReply(
  context: ShoppingAgentToolContext,
  request: ShoppingAgentGuidanceRequest,
  warnings: string[]
): Promise<ShoppingAgentReply> {
  return finalise({
    ...(await composeShoppingGuidance(context, request)),
    context,
    language: request.language,
    source: "guided",
    warnings
  });
}

function emptyReply(answer: string, source: ShoppingAgentSource): ShoppingAgentReply {
  return {
    action: null,
    actionPreview: null,
    answer,
    comparison: null,
    followUps: [],
    handoffHref: null,
    products: [],
    source,
    submissionId: null,
    warnings: []
  };
}

/**
 * Turn ids into cards, and a proposal into a confirmation — or drop both.
 *
 * This is the step that keeps a language model from selling a product that does
 * not exist. Whatever ids the model named are re-read from this store's public
 * catalogue here, so a card is always the shop's own live price, stock and
 * image; an id it invented, or one belonging to another shop, produces nothing
 * at all rather than a card the shopper cannot buy.
 */
async function finalise(params: {
  action: ShoppingAgentAction | null;
  answer: string;
  compareIds: string[];
  context: ShoppingAgentToolContext;
  followUps: string[];
  language: ShoppingAgentLanguage;
  /** Whether the reply ends at the checkout page. */
  openCheckout: boolean;
  productIds: string[];
  source: ShoppingAgentSource;
  warnings: string[];
}): Promise<ShoppingAgentReply> {
  const { action, compareIds, context, followUps, language, source } = params;
  const proposal = action ? await describeShoppingAgentAction(context, action, language) : null;
  const refused = proposal?.ok === false ? proposal : null;
  const offered = proposal?.ok ? proposal : null;
  const openCheckout = refused ? refused.openCheckout : params.openCheckout;
  const [products, comparison, cart] = await Promise.all([
    buildProductCards(context, [
      ...new Set([...(refused?.productId ? [refused.productId] : []), ...params.productIds])
    ]),
    compareIds.length >= 2
      ? compareProducts(context.store.id, compareIds, context.basePath)
      : Promise.resolve(null),
    openCheckout ? readCartView(context.store.id, context.basePath) : Promise.resolve(null)
  ]);

  return {
    action: offered?.action ?? null,
    actionPreview: offered?.preview ?? null,
    // A refused proposal replaces the reply rather than being noted under it:
    // the reply is the sentence asking them to confirm it.
    answer: refused?.problem ?? params.answer,
    comparison,
    followUps,
    handoffHref: cart && cart.itemCount > 0 ? cart.checkoutHref : null,
    products,
    source,
    submissionId: offered?.action.type === "place_order" ? randomUUID() : null,
    warnings: params.warnings
  };
}

async function buildProductCards(
  context: ShoppingAgentToolContext,
  productIds: string[]
): Promise<ShoppingAgentProductCard[]> {
  if (productIds.length === 0) {
    return [];
  }

  const products = await findPublicProducts(context.store.id, productIds);
  const variants = await readVariants(context.store.id, products);

  return products.map((product) =>
    toProductCard(product, {
      basePath: context.basePath,
      variants: variants.get(product.id) ?? []
    })
  );
}

/** One line about the basket, for both prompts. */
async function describeCartForPrompt(context: ShoppingAgentToolContext) {
  const cart = await readCartView(context.store.id, context.basePath);

  if (cart.itemCount === 0) {
    return "empty";
  }

  return `${cart.lines
    .map((line) => `${line.quantity}x ${line.title} (lineId ${line.lineId})`)
    .join(", ")} — subtotal ${cart.subtotal} ${context.store.currency} before delivery`;
}

/* -------------------------------------------------------------------------- */
/*                        Proposals, and running them                         */
/* -------------------------------------------------------------------------- */

type DescribedAction =
  | { action: ShoppingAgentAction; ok: true; preview: ShoppingAgentActionPreview }
  | {
      ok: false;
      openCheckout: boolean;
      /** Why there is no Confirm button, as the reply the shopper reads. */
      problem: string;
      /** The product to show a card for, so they can settle it themselves. */
      productId?: string;
    };

/**
 * The proposal in the shopper's words, or the reason it cannot be offered.
 *
 * Refusing here is what keeps an invented id, a sold-out size or a shipping rate
 * from another shop off the Confirm button: the execution would have failed, and
 * a shopper who pressed it would have been shown a change that was never
 * possible.
 */
export async function describeShoppingAgentAction(
  context: ShoppingAgentToolContext,
  action: ShoppingAgentAction,
  language: ShoppingAgentLanguage = "en"
): Promise<DescribedAction> {
  const say = sayIn(language);
  const refuse = (
    problem: string,
    rest: { openCheckout?: boolean; productId?: string } = {}
  ): DescribedAction => ({ ok: false, openCheckout: false, problem, ...rest });
  const label = SHOPPING_AGENT_ACTION_LABELS[action.type];
  const weight = SHOPPING_AGENT_ACTION_WEIGHTS[action.type];
  const currency = context.store.currency;

  if (action.type === "add_to_cart") {
    const product = await findPublicProduct(context.store.id, action.productId);

    if (!product) {
      return refuse(
        say(
          "I could not find that product in this shop. Tell me its name and I will look again.",
          "পণ্যটি এই দোকানে পেলাম না। নাম বলুন, আবার খুঁজে দেখছি।"
        )
      );
    }

    const variants = (await readVariants(context.store.id, [product])).get(product.id) ?? [];
    const variant =
      variants.length === 1 ? variants[0] : variants.find((entry) => entry.id === action.variantId);

    // A product with options and no option chosen would be added as no option at
    // all, which the seller cannot pack. A question rather than the wrong size.
    if (variants.length > 0 && !variant) {
      const choices = variants
        .filter((entry) => variantInStock(product, entry))
        .slice(0, 8)
        .map((entry) => entry.title)
        .join(", ");

      return refuse(
        choices
          ? say(
              `${product.title} comes in: ${choices}. Which one would you like?`,
              `${product.title} পাওয়া যায়: ${choices}। কোনটি নেবেন?`
            )
          : say(`${product.title} is out of stock.`, `${product.title} এখন স্টকে নেই।`),
        { productId: product.id }
      );
    }

    const cart = await getCart(context.store.id);
    const inCart = cart.items
      .filter((item) => item.productId === product.id && item.variantId === (variant?.id ?? null))
      .reduce((total, item) => total + item.quantity, 0);
    const shelf = variant ?? { continueSelling: false, stockQuantity: product.stockQuantity };

    if (!variantInStock(product, shelf, inCart + action.quantity)) {
      const name = variant ? `${product.title} (${variant.title})` : product.title;
      const left = Math.max(0, shelf.stockQuantity);

      return refuse(
        left === 0
          ? say(`${name} is out of stock.`, `${name} এখন স্টকে নেই।`)
          : say(
              `Only ${left} of ${name} left${inCart ? `, and you already have ${inCart} in your cart` : ""}.`,
              `${name} আর মাত্র ${left}টি আছে${inCart ? `, আপনার কার্টে আছে ${inCart}টি` : ""}।`
            ),
        { productId: product.id }
      );
    }

    const unitPrice = variant?.price ?? product.price.toString();

    return offer(
      { ...action, variantId: variant?.id ?? null },
      {
        label,
        rows: [
          { label: "Product", value: product.title },
          ...(variant ? [{ label: "Option", value: variant.title }] : []),
          { label: "Quantity", value: String(action.quantity) },
          { label: "Price", value: formatStorefrontMoney(unitPrice, currency) },
          {
            label: "Line total",
            value: formatStorefrontMoney(Number(unitPrice) * action.quantity, currency)
          }
        ],
        weight
      }
    );
  }

  if (action.type === "remove_from_cart") {
    const cart = await readCartView(context.store.id, context.basePath);
    const line = cart.lines.find((entry) => entry.lineId === action.lineId);

    if (!line) {
      return refuse(say("That is not in your cart.", "এটি আপনার কার্টে নেই।"));
    }

    return offer(action, {
      label,
      rows: [
        { label: "Item", value: line.title },
        { label: "Quantity", value: String(line.quantity) },
        { label: "Comes off", value: formatStorefrontMoney(line.lineTotal, currency) }
      ],
      weight
    });
  }

  const cart = await getCart(context.store.id);

  // An order for an empty cart is not a proposal, it is a dead button.
  if (cart.items.length === 0) {
    return refuse(
      say(
        "Your cart is empty, so there is nothing to order yet. Tell me which product to add first.",
        "আপনার কার্ট খালি, তাই এখনো অর্ডার করা যাচ্ছে না। আগে কোন পণ্যটি যোগ করব, বলুন।"
      )
    );
  }

  const { body } = action;
  const [rates, methods, freeShipping, hasFreeShippingProduct, needsPhoneCode] = await Promise.all([
    getEnabledShippingRates(context.store.id),
    getEnabledPaymentMethods(context.store.id),
    getFreeShippingRule(context.store.id),
    cartEarnsFreeShipping(
      context.store.id,
      cart.items.map((item) => item.productId)
    ),
    isCheckoutPhoneOtpRequired(context.store.id)
  ]);

  // Said before the shopper confirms rather than after: the order would be
  // refused, and they would have read the whole card for nothing.
  if (body.paymentMethod === "COD" && needsPhoneCode) {
    return refuse(
      say(
        "This shop sends a code to your phone before a cash-on-delivery order, so please finish on the checkout page. Your cart is ready there.",
        "ক্যাশ অন ডেলিভারির আগে এই দোকান আপনার ফোনে একটি কোড পাঠায়, তাই অর্ডারটি চেকআউট পেজে শেষ করুন। আপনার কার্ট সেখানে আছে।"
      ),
      { openCheckout: true }
    );
  }

  const rate = rates.find((entry) => entry.id === body.shippingRateId);
  const method = methods.find((entry) => entry.type === body.paymentMethod);

  // Both are re-read from the store rather than taken from the proposal, so a
  // model that named a shipping rate from another shop — or one the seller has
  // since switched off — produces no button instead of a failing order.
  if (!rate) {
    const areas = rates.map((entry) => entry.name).join(", ");

    return refuse(
      say(`Which delivery area are you in: ${areas}?`, `কোন এলাকায় ডেলিভারি হবে: ${areas}?`),
      { openCheckout: rates.length === 0 }
    );
  }

  if (!method) {
    const names = methods.map((entry) => entry.name).join(", ");

    return refuse(
      say(
        `This shop takes ${names}. Which would you like?`,
        `এখানে পেমেন্ট: ${names}। কোনটি নেবেন?`
      ),
      { openCheckout: methods.length === 0 }
    );
  }

  // Priced by the functions checkout charges by, so the total above Confirm is
  // the total on the order: free delivery, bundle savings and the coupon
  // included. What is written down is still worked out again inside the order.
  const subtotal = Number(cart.totals.subtotal);
  const shipping = resolveShippingCharge(freeShipping, {
    hasFreeShippingProduct,
    rateAmount: rate.amount.toString(),
    subtotal,
    zoneId: rate.zoneId
  });
  const quote = await quoteCheckoutDiscounts(context.store.id, {
    cart,
    couponCode: body.couponCode,
    customerPhone: body.phone,
    shippingAmount: shipping
  });

  if (quote.coupon?.ok === false) {
    return refuse(
      say(
        `${quote.coupon.message} Shall I place the order without the coupon?`,
        `কুপনটি কাজ করছে না: ${quote.coupon.message} কুপন ছাড়া অর্ডার করব?`
      )
    );
  }

  const bundleSaving = Number(quote.bundleDiscountAmount);
  const couponSaving = Number(quote.coupon?.discountAmount ?? 0);
  const total = formatStorefrontMoney(
    subtotal + Number(shipping) - bundleSaving - couponSaving,
    currency
  );

  // A wallet payment happens before the order, so they need the amount and the
  // number to send it to, not a card they cannot confirm yet.
  if (isManualPaymentType(body.paymentMethod) && !body.paymentReference) {
    const account = method.accountNumber ? ` (${method.accountNumber})` : "";

    return refuse(
      [
        say(
          `Please send ${total} with ${method.name}${account} first, then give me the transaction id.`,
          `আগে ${method.name}-এ${account} ${total} পাঠান, তারপর ট্রানজেকশন আইডি দিন।`
        ),
        method.instructions ?? ""
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  return offer(action, {
    label,
    rows: [
      {
        label: "Items",
        value: cart.items
          .map(
            (item) =>
              `${item.quantity} × ${item.title}${item.variantTitle ? ` (${item.variantTitle})` : ""}`
          )
          .join(", ")
      },
      { label: "Subtotal", value: formatStorefrontMoney(subtotal, currency) },
      ...(bundleSaving > 0
        ? [{ label: "Bundle saving", value: `-${formatStorefrontMoney(bundleSaving, currency)}` }]
        : []),
      {
        label: "Delivery",
        value: `${rate.name} — ${Number(shipping) > 0 ? formatStorefrontMoney(shipping, currency) : "Free"}`
      },
      ...(quote.coupon
        ? [
            {
              label: `Coupon ${quote.coupon.couponCode}`,
              value: `-${formatStorefrontMoney(couponSaving, currency)}`
            }
          ]
        : []),
      { label: "Total", value: total },
      { label: "Deliver to", value: body.name },
      { label: "Phone", value: body.phone },
      { label: "Address", value: shortAddress(body) },
      { label: "Payment", value: method.name },
      ...(body.paymentReference ? [{ label: "Transaction id", value: body.paymentReference }] : [])
    ],
    weight
  });
}

function offer(action: ShoppingAgentAction, preview: ShoppingAgentActionPreview): DescribedAction {
  return { action, ok: true, preview };
}

function shortAddress(body: {
  addressLine1: string;
  area?: string | undefined;
  city?: string | undefined;
  district: string;
}) {
  return [body.addressLine1, body.area, body.city, body.district].filter(Boolean).join(", ");
}

/**
 * Run the change the shopper pressed Confirm on.
 *
 * Straight through `cart.service.ts` and `checkout.service.ts` — the same
 * functions `/api/cart` and `/api/checkout` call — so this path adds no write of
 * its own. Every stock check, coupon claim, plan limit and duplicate-submission
 * guard the storefront's own buttons trigger still happens, because it is the
 * same code doing it.
 *
 * The action is re-parsed by the caller and each target re-read here through
 * store-scoped functions, so a payload edited in the browser can still only do
 * what that shopper could do from the shop's own pages.
 */
export async function runShoppingAgentAction(params: {
  action: ShoppingAgentAction;
  basePath: string;
  clientIp: string | null;
  gaCookie: string | undefined;
  store: ShoppingAgentStore;
  /** From the proposal the shopper confirmed. See `placeOrderFromChat`. */
  submissionId: string | null;
}): Promise<ShoppingAgentActionResult> {
  const { action, basePath, clientIp, gaCookie, store, submissionId } = params;

  try {
    if (action.type === "add_to_cart") {
      const product = await findPublicProduct(store.id, action.productId);

      if (!product) {
        return failure("That product is not available in this shop any more.", null);
      }

      // The card that offered a plain Add to cart may be older than the options
      // the seller has since given the product.
      if (!action.variantId && (await readVariants(store.id, [product])).has(product.id)) {
        return failure(
          `${product.title} comes in more than one option. Open it to choose yours.`,
          null
        );
      }

      await addToCart(
        store.id,
        action.productId,
        action.quantity,
        action.variantId ?? null,
        "CART"
      );

      return {
        cart: await readCartView(store.id, basePath),
        message: `${product.title} is in your cart.`,
        ok: true,
        order: null
      };
    }

    if (action.type === "remove_from_cart") {
      await removeCartItem(store.id, action.lineId);

      return {
        cart: await readCartView(store.id, basePath),
        message: "Removed from your cart.",
        ok: true,
        order: null
      };
    }

    return await placeOrderFromChat({
      basePath,
      body: action.body,
      clientIp,
      gaCookie,
      store,
      submissionId
    });
  } catch (error) {
    // `CheckoutError` and the cart service's own throws are already sentences
    // written for a shopper — out of stock, an expired coupon, a cart that
    // emptied in another tab. Anything else is not described to the browser.
    if (error instanceof CheckoutError) {
      return failure(error.message, `${basePath}/checkout`);
    }

    if (error instanceof ZodError) {
      return failure(
        error.issues[0]?.message ?? "Some of those order details were not right.",
        `${basePath}/checkout`
      );
    }

    console.error("[shopping-agent] action failed:", error);

    // A plain `Error` is one of ours. A database or runtime error is a subclass,
    // and its message names tables.
    return failure(
      error instanceof Error && error.constructor === Error && error.message
        ? error.message
        : "That did not go through. Try it from the shop pages instead.",
      action.type === "place_order" ? `${basePath}/checkout` : null
    );
  }
}

/**
 * Search → recommend → cart → **order → payment link**, without leaving the chat.
 *
 * One thing is refused here rather than attempted: a shop that verifies phone
 * numbers on cash-on-delivery needs an SMS code, and there is no way to collect
 * one in a chat bubble. Those shoppers are handed the checkout page with their
 * cart intact, which is the page built to run that exchange. Everything else
 * goes through `createCheckoutOrder` unchanged.
 *
 * The submission id belongs to the proposal, not to the press: it was minted with
 * the card and comes back with its Confirm. That is what makes a double tap, or a
 * second press after the connection dropped and nobody saw the answer, return the
 * order that already exists instead of buying the basket twice, using the same
 * unique index the checkout form relies on. Minting it here gave every press an
 * id of its own, which protected nothing.
 */
async function placeOrderFromChat(params: {
  basePath: string;
  body: ShoppingAgentOrderBody;
  clientIp: string | null;
  gaCookie: string | undefined;
  store: ShoppingAgentStore;
  submissionId: string | null;
}): Promise<ShoppingAgentActionResult> {
  const { basePath, body, clientIp, gaCookie, store, submissionId } = params;

  if (body.paymentMethod === "COD" && (await isCheckoutPhoneOtpRequired(store.id))) {
    return failure(
      "This shop confirms your phone number with a code before a cash-on-delivery order. Your cart is ready — open checkout to enter it and finish.",
      `${basePath}/checkout`
    );
  }

  const { order, replayed } = await createCheckoutOrder(
    store,
    {
      ...body,
      // Present even when the shopper never gave one: the checkout form always
      // posts this key, so its schema expects it, and a chat body that simply
      // lacks it would not be the same shape as a blank form field.
      email: body.email,
      // The fields `shoppingAgentOrderBodySchema` drops, spelled out as absent
      // rather than left off. `checkoutSchema` treats them as present and
      // undefined, and stating them here is what makes the omission a decision a
      // reader can see instead of a gap in a spread.
      checkoutScope: undefined,
      orderBumpProductId: undefined,
      paymentNote: undefined,
      submissionId: submissionId ?? randomUUID(),
      verificationCode: undefined
    },
    { ipAddress: clientIp }
  );

  // A replay means the confirmation SMS has already gone and the purchase has
  // already been reported. Sending either again is exactly the damage the
  // submission key exists to prevent.
  if (!replayed) {
    await completeCheckoutOrder({ gaCookie, order, store });
  }

  const methods = await getEnabledPaymentMethods(store.id);
  const method = methods.find((entry) => entry.type === order.paymentMethodType);

  return {
    cart: await readCartView(store.id, basePath),
    message: `Order ${order.orderNumber} is placed.`,
    ok: true,
    order: {
      currency: order.currency,
      orderNumber: order.orderNumber,
      // The payment link: the shop's own order page, which already carries the
      // total, the method chosen and — for bKash, Nagad or Rocket — the seller's
      // account number and what to do with it. Relative, so it resolves on a
      // subdomain, a custom domain and the local path form alike.
      paymentHref: `${basePath}/thank-you/${order.orderNumber}`,
      paymentInstructions: method?.instructions ?? null,
      paymentLabel: order.paymentMethodName,
      total: order.totalAmount.toString()
    }
  };
}

function failure(error: string, handoffHref: string | null): ShoppingAgentActionResult {
  return { error, handoffHref, ok: false };
}
