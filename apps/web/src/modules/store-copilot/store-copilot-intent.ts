/**
 * What a question is about, without a model.
 *
 * The deterministic briefing needs to route "which products are low on stock"
 * to the inventory read and "এই মাসে মোট বিক্রি কত?" to the revenue figures, and
 * it has to do it with no AI at all — that is the whole point of the fallback.
 *
 * Kept in its own module so it is a pure function with no imports: the briefing
 * that uses it pulls in the whole read layer and, through it, Prisma, which
 * makes it awkward to check. This file can be imported and driven on its own,
 * which is what `npm run verify:store-copilot` does.
 */

/** Every intent, in the order it is tested. First match wins. */
export const STORE_COPILOT_INTENTS = [
  "coupons",
  "inventory",
  "customers",
  "products",
  "orders",
  "revenue",
  "overview"
] as const;

export type StoreCopilotIntent = (typeof STORE_COPILOT_INTENTS)[number];

/**
 * Bangla, English and Bangla typed in English letters, because the store is
 * Bangladeshi and all three are how its seller types.
 *
 * Matching is substring-based rather than on word boundaries: Bangla inflects by
 * suffix, so "স্টকে" and "স্টক" must both hit, and `\b` does not mean anything
 * useful against Bengali script anyway. A false positive costs a slightly wrong
 * section of the briefing, never a wrong number — every figure is read from the
 * store either way.
 */
export const STORE_COPILOT_INTENT_KEYWORDS: Record<
  Exclude<StoreCopilotIntent, "overview">,
  readonly string[]
> = {
  // The briefing has no coupon data and cannot draft one. Recognised so it can
  // say that, instead of answering "create a coupon" with today's revenue.
  coupons: ["coupon", "discount code", "promo code", "কুপন", "ডিসকাউন্ট কোড", "kupon"],
  customers: ["customer", "buyer", "client", "গ্রাহক", "কাস্টমার", "ক্রেতা", "grahok", "kreta"],
  inventory: [
    "stock",
    "inventory",
    "restock",
    "reorder",
    "running out",
    "স্টক",
    "মজুদ",
    "মজুত",
    // Never a bare "শেষ": it is also "last", as in "শেষ অর্ডার কোনটা?".
    "শেষ হয়ে",
    "শেষ হচ্ছে",
    "শেষের পথে",
    "ফুরিয়ে",
    "stok",
    "shesh hoye"
  ],
  orders: ["order", "pending", "delivery", "shipment", "অর্ডার", "ডেলিভারি", "পেন্ডিং"],
  products: [
    "product",
    "best seller",
    "bestseller",
    "best-selling",
    "best selling",
    "top selling",
    "catalogue",
    "catalog",
    "পণ্য",
    "প্রোডাক্ট",
    "সেরা",
    "বিক্রিত",
    "ponno"
  ],
  revenue: [
    "revenue",
    "sales",
    // "sell" as well as "sold": "how much did we sell this month" is one of the
    // follow-ups the briefing itself offers, and it has to route home. Safe this
    // far down the list — "best selling" already matched `products` two tests
    // ago, so a bestseller question never reaches here.
    "sell",
    "sold",
    "income",
    "earning",
    "turnover",
    "বিক্রি",
    "বিক্রয়",
    "আয়",
    "রেভিনিউ",
    "bikri",
    "bikroy"
  ]
};

/**
 * Inventory is tested before the rest and revenue last, and the order is the
 * design.
 *
 * "Which products are low on stock" mentions products, and "how were sales this
 * month" mentions nothing else — so the more specific asks are tried before the
 * ones whose keywords appear inside them. `overview` is the answer when nothing
 * matched, which is also the right answer to "how are we doing?".
 */
export function classifyStoreCopilotQuestion(question: string): StoreCopilotIntent {
  const text = normalize(question);

  for (const intent of STORE_COPILOT_INTENTS) {
    if (intent === "overview") {
      continue;
    }

    if (
      STORE_COPILOT_INTENT_KEYWORDS[intent].some((keyword) => text.includes(normalize(keyword)))
    ) {
      return intent;
    }
  }

  return "overview";
}

/** Whether a stock question is about what has run out, not what is running low. */
export function asksWhatIsSoldOut(question: string) {
  return ["out of stock", "sold out", "স্টক আউট", "স্টকে নেই", "স্টক নেই", "stock nai"].some(
    (phrase) => normalize(question).includes(normalize(phrase))
  );
}

/** Words that only a question in Bangla has, as they are typed in English letters. */
const BANGLISH =
  /\b(koto|koyta|koita|kototuku|bikri|bikroy|taka|hoise|hoyeche|hoyse|ache|achhe|koro|koren|korun|dekhao|dekhan|banao|ajke|gotokal|kemon|mashe|maser|ponno|grahok|amar|kothay|keno)\b/i;

/** Whether to answer in Bangla: Bengali script, or Bangla typed in English letters. */
export function isBanglaQuestion(question: string) {
  return /[\u0980-\u09ff]/.test(question) || BANGLISH.test(question);
}

/**
 * "য়" is one character on some Bangla keyboards and two on others, and the two
 * never match as typed. NFC makes them the same.
 */
function normalize(text: string) {
  return text.normalize("NFC").toLowerCase();
}
