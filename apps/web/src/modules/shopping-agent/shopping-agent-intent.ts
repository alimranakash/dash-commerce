/**
 * What a shopper wants, without a model.
 *
 * The guided assistant needs to route "show me something under 2000 taka" to a
 * price-capped search, "what's in my cart" to the cart, and "৩০০০ টাকার নিচে
 * শাড়ি" to both — with no AI at all, because that is what a shop on a plan but
 * without its own provider key actually gets.
 *
 * Kept in its own module so it is a pure function with no imports: the guide
 * that uses it pulls in the storefront read layer and, through it, Prisma, which
 * makes it awkward to check. This file can be imported and driven on its own,
 * which is what `npm run verify:shopping-agent` does.
 *
 * Three ways of writing are read, because all three arrive: English, Bangla, and
 * Bangla typed in English letters ("2000 takar niche bag dekhan").
 */

/** Every intent, in the order it is tested. First match wins. */
export const SHOPPING_AGENT_INTENTS = [
  "greeting",
  "yes",
  "add",
  "delivery",
  "cart",
  "checkout",
  "compare",
  "categories",
  "popular",
  "newest",
  "cheapest",
  "browse"
] as const;

export type ShoppingAgentIntent = (typeof SHOPPING_AGENT_INTENTS)[number];

/**
 * Bengali keywords match anywhere, because Bangla inflects by suffix and "কার্টে"
 * has to hit "কার্ট". Latin ones match from the start of a word, so "vs" is not
 * found in "canvas" nor "cod" in "barcode".
 *
 * A word that is also something a shop sells is not in here: "ব্যাগ" used to mean
 * the cart, so a shopper asking for a bag was told their cart was empty.
 */
export const SHOPPING_AGENT_INTENT_KEYWORDS: Record<
  Exclude<ShoppingAgentIntent, "browse" | "greeting" | "yes">,
  readonly string[]
> = {
  add: [
    "to my cart",
    "to the cart",
    "to cart",
    "in my cart please",
    "cart e add",
    "carte add",
    "cart e jog",
    "add koro",
    "add koren",
    "add korun",
    "কার্টে যোগ",
    "কার্টে দিন",
    "কার্টে দাও",
    "কার্টে রাখ",
    "কার্টে অ্যাড",
    "কার্টে এড"
  ],
  cart: ["my cart", "in the cart", "the cart", "my basket", "cart e", "carte", "কার্ট", "ঝুড়িতে"],
  categories: [
    "categor",
    "what do you sell",
    "what do you have",
    "what else do you",
    "collection",
    "ki ki ache",
    "ki ki pawa",
    "ki sell",
    "ki bikri",
    "ক্যাটাগরি",
    "কী কী",
    "কি কি",
    "কী বিক্রি",
    "কি বিক্রি"
  ],
  cheapest: [
    "cheap",
    "budget",
    "affordable",
    "lowest price",
    "less expensive",
    "sosta",
    "shosta",
    "kom dam",
    "kom dame",
    "সস্তা",
    "কম দাম",
    "কমদাম",
    "বাজেট"
  ],
  checkout: [
    "checkout",
    "check out",
    "place the order",
    "place an order",
    "place my order",
    "buy now",
    "order now",
    "how do i order",
    "how to order",
    "order kor",
    "order dite",
    "order dibo",
    "চেকআউট",
    "অর্ডার"
  ],
  compare: [
    "compare",
    "comparison",
    "difference between",
    "which is better",
    "which one is better",
    "vs",
    "versus",
    "tulona",
    "konta valo",
    "konta bhalo",
    "তুলনা",
    "পার্থক্য",
    "কোনটা ভালো",
    "কোনটি ভালো"
  ],
  delivery: [
    "deliver",
    "shipping",
    "payment",
    "how do i pay",
    "how can i pay",
    "cash on",
    "bkash",
    "nagad",
    "ডেলিভারি",
    "ডেলিভারী",
    "পেমেন্ট",
    "বিকাশ",
    "নগদ",
    "ক্যাশ অন"
  ],
  newest: ["new arrival", "newest", "latest", "what is new", "what's new", "notun", "নতুন"],
  popular: [
    "best sell",
    "bestsell",
    "popular",
    "trending",
    "most sold",
    "beshi bikri",
    "jonopriyo",
    "জনপ্রিয়",
    "বেশি বিক্রি",
    "বেস্ট সেল"
  ]
};

const GREETING = nfc(
  /^(?:(?:hi+|hello|hey|hlw|helo|salam|slm|good (?:morning|afternoon|evening)|ass?alamu?\s*(?:o|w)?a?laikum|assalamualaikum|apu|apa|bhai|vai|bhaiya|there|sir|madam|হাই|হ্যালো|হেলো|সালাম|আসসালামু|আলাইকুম|আসসালামুআলাইকুম|আপু|ভাই|ভাইয়া)[\s!.,?।]*)+$/u
);

/** The whole message, never part of one: "ok show me bags" is about bags. */
const YES = nfc(
  /^(?:(?:yes|yeah|yep|ok|okay|sure|confirm|ji|jee|hya|haa|ha|hae|thik|ache|achhe|please|হ্যাঁ|হ্যা|হা|জি|জ্বি|জ্বী|জী|ঠিক|আছে|ওকে|আচ্ছা)[\s!.,।]*)+$/u
);

/**
 * "য়", "ড়" and "ঢ়" are one character on some Bangla keyboards and two on
 * others, and the two never match as typed. NFC makes them the same.
 */
function normalise(text: string) {
  return text.normalize("NFC").toLowerCase();
}

/** The same for a pattern, which is matched against text `normalise` has been over. */
function nfc(pattern: RegExp) {
  return new RegExp(pattern.source.normalize("NFC"), pattern.flags);
}

export function classifyShoppingAgentMessage(message: string): ShoppingAgentIntent {
  const text = normalise(message).trim();

  if (GREETING.test(text)) {
    return "greeting";
  }

  if (YES.test(text)) {
    return "yes";
  }

  for (const intent of SHOPPING_AGENT_INTENTS) {
    if (intent === "browse" || intent === "greeting" || intent === "yes") {
      continue;
    }

    if (SHOPPING_AGENT_INTENT_KEYWORDS[intent].some((keyword) => mentions(text, keyword))) {
      return intent;
    }
  }

  return "browse";
}

function mentions(text: string, keyword: string) {
  const wanted = normalise(keyword);

  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
    if (!/[a-z]/.test(wanted) || at === 0 || !/[a-z0-9]/.test(text[at - 1] ?? "")) {
      return true;
    }
  }

  return false;
}

export type ShoppingAgentLanguage = "bn" | "en";

/** Bangla words in English letters that no English sentence to a shop contains. */
const BANGLISH =
  /(?:^|[^a-z])(?:koto|koyta|koita|ache|achhe|ase|nai|nei|dekhao|dekhan|dekhaw|chai|lagbe|dorkar|niche|moddhe|modhe|upore|opore|takar|dam|daam|sosta|shosta|kemon|kivabe|kibhabe|korbo|korte|koren|korun|dibo|diben|apnar|apnader|amar|amake|eta|etar|ota|konta|ar|bhai|vai|ki|kichu|valo|bhalo|jonno|hobe|parbo|kinbo|kinte|nibo|niben)(?![a-z])/;

/**
 * Which language to answer in.
 *
 * Judged from the newest message that gives itself away, so "L" or "ok" in the
 * middle of a Bangla conversation does not switch the shop to English.
 */
export function shopperLanguage(message: string, earlier: string[] = []): ShoppingAgentLanguage {
  if (isBangla(message)) {
    return "bn";
  }

  const words = message.trim().split(/\s+/).length;
  const previous = earlier[earlier.length - 1];

  return words <= 2 && previous !== undefined && isBangla(previous) ? "bn" : "en";
}

function isBangla(message: string) {
  return /[\u0980-\u09ff]/.test(message) || BANGLISH.test(message.toLowerCase());
}

/** "The first one", "২য়টা", "last": which of the products just shown, from 0, or null. */
export function readShownPosition(message: string, count: number) {
  const text = normaliseDigits(normalise(message));
  const position = ORDINALS.findIndex((pattern) => pattern.test(text));

  if (position !== -1) {
    return position < count ? position : null;
  }

  if (/(?:^|[^a-z])(?:last|shesh)(?![a-z])|শেষের|শেষটা/.test(text)) {
    return count > 0 ? count - 1 : null;
  }

  // "Add it" is only about the one product on show when there is only one.
  return count === 1 && refersToOneProduct(message) ? 0 : null;
}

const ORDINALS = [
  /(?:^|[^a-z])(?:first|1st|prothom|1\s*(?:no|number))(?![a-z])|প্রথম|1ম|1\s*নম্বর/,
  /(?:^|[^a-z])(?:second|2nd|ditiyo|dwitiyo|2\s*(?:no|number))(?![a-z])|দ্বিতীয়|2য়|2\s*নম্বর/,
  /(?:^|[^a-z])(?:third|3rd|tritiyo|3\s*(?:no|number))(?![a-z])|তৃতীয়|3য়|3\s*নম্বর/,
  /(?:^|[^a-z])(?:fourth|4th|choturtho|4\s*(?:no|number))(?![a-z])|চতুর্থ|4র্থ|4\s*নম্বর/
].map(nfc);

/** "This", "it", "এটা": a product pointed at rather than named. */
export function refersToOneProduct(message: string) {
  return /(?:^|[^a-z])(?:this|it|its|eta|etar|eti|ota|otar)(?![a-z])|এটা|এটি|এটার|ওটা|এই /.test(
    normalise(message)
  );
}

export type ShoppingAgentBudget = {
  maxPrice?: number;
  minPrice?: number;
};

/**
 * Bengali digits, so "৩০০০ টাকার নিচে" is a number and not a word.
 *
 * Done before any pattern runs rather than inside each one: a message can mix
 * scripts ("২০০০ to 5000 taka") and normalising once means every pattern below
 * only has to know about ASCII digits.
 */
const BENGALI_DIGITS = "০১২৩৪৫৬৭৮৯";

export function normaliseDigits(value: string) {
  return value.replace(/[০-৯]/g, (digit) => String(BENGALI_DIGITS.indexOf(digit)));
}

const MONEY_WORD = String.raw`\s*(?:taka|takar|tk|bdt|৳|টাকার|টাকা)?\s*(?:er|r|এর|র)?\s*`;
const BELOW_BEFORE = "under|below|less than|within|upto|up to|max|maximum|cheaper than";
const BELOW_AFTER =
  "niche|nicher|moddhe|modhe|vitore|bhitore|kome|নিচে|নীচে|মধ্যে|ভেতরে|ভিতরে|কমে|or less|or below";
const ABOVE_BEFORE = "over|above|more than|at least|minimum";
const ABOVE_AFTER = "upore|opore|uporer|beshi|theke beshi|উপরে|ওপরে|বেশি|or more|or above";

/**
 * What the shopper said they would spend.
 *
 * A range is tested before a ceiling, because "under 5000" is a substring of how
 * people write the top of a range. In Bangla the word comes after the amount
 * ("২০০০ টাকার উপরে"), in English before it, and a floor written the Bangla way
 * used to fall through to the last rule and be read as a ceiling.
 *
 * A number of taka with no qualifier at all is read as a ceiling. That is the
 * reading that matches how people actually shop — somebody who types "shirt 1500
 * taka" wants a shirt for about 1500, not one at exactly 1500.
 */
export function readShoppingBudget(message: string): ShoppingAgentBudget {
  const text = normaliseDigits(normalise(message))
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(/(\d+(?:\.\d+)?)\s*(?:k(?![a-z])|hajar|hazar|হাজার)/g, (_, amount: string) =>
      String(Math.round(Number(amount) * 1000))
    );
  const range =
    /(\d{2,8})\s*(?:taka|tk|টাকা|৳)?\s*(?:-|–|to|and|theke|থেকে)\s*[৳$]?\s*(\d{2,8})/.exec(text);

  if (range) {
    const first = Number(range[1]);
    const second = Number(range[2]);

    return { maxPrice: Math.max(first, second), minPrice: Math.min(first, second) };
  }

  const floor = amountBefore(text, ABOVE_AFTER) ?? amountAfter(text, ABOVE_BEFORE);

  if (floor !== null) {
    return { minPrice: floor };
  }

  const ceiling = amountAfter(text, BELOW_BEFORE) ?? amountBefore(text, BELOW_AFTER);

  if (ceiling !== null) {
    return { maxPrice: ceiling };
  }

  const bare = /(?:[৳$]\s*(\d{3,8}))|(?:(\d{3,8})\s*(?:taka|tk|bdt|৳|টাকা))/.exec(text);
  const amount = bare?.[1] ?? bare?.[2];

  return amount ? { maxPrice: Number(amount) } : {};
}

/** "under 2000" */
function amountAfter(text: string, words: string) {
  const found = new RegExp(`(?:^|[^a-z])(?:${words})\\s*(?:tk|bdt)?\\s*[৳$]?\\s*(\\d{2,8})`).exec(
    text
  );

  return found?.[1] ? Number(found[1]) : null;
}

/** "২০০০ টাকার নিচে", "2000 takar niche" */
function amountBefore(text: string, words: string) {
  const found = new RegExp(
    `(\\d{2,8})${MONEY_WORD}(?:theke\\s*|থেকে\\s*|cheye\\s*|চেয়ে\\s*)?(?:${words})`.normalize(
      "NFC"
    )
  ).exec(text);

  return found?.[1] ? Number(found[1]) : null;
}

/**
 * The message with the shopping scaffolding taken out, so what is left is what
 * they are actually looking for.
 *
 * "show me some cheap headphones under 3000 taka" has to reach the search index
 * as "headphones": every word left in is another word a product has to match.
 * The list deliberately only holds words that are never a product.
 */
const QUERY_STOP_WORDS = new Set(
  `
  a about above add all also am an and any anything are as at available be below best better between
  both browse budget buy can cart cheap cheaper cheapest choose compare comparison cost could
  decide difference do does else expensive find first for from get gift give good have hello help
  hey hi how i in is it item items its last latest less like looking low lowest me month more most
  much my need new newest not of on one ones or order over piece please popular price priced
  product products range recommend second see sell seller sellers selling shop show some something
  stock store suggest taka than thanks that the them there these thing things this those tk to
  two under up us versus vs want what when where which will with within would you your
  ache achhe add amar amake amader apnar apnader ar ase bhai bhalo bikri chai dam dame daam dekhan
  dekhao dekhaw dibo diben dorkar ebong er eta etar hobe jonno kena kemon ki kichu kinbo kinte
  kivabe kom koren korun koro korte konta koto lagbe modhe moddhe nai nei nibo niben niche naki
  notun ota parbo protham shob shobcheye sob sobcheye shosta sosta takar theke upore opore valo vai
  আছে আমার আমাকে আমাদের আমি আপনার আপনাদের আপনি আর আরও একটা একটি একটু এই এটা এটি এটার এবং ও ওটা কত
  কতো কম কমে কমের কার্টে কি কী কিছু কিনতে কিনব কিনবো কোন কোনটা কোনো করুন করো করতে করে চাই চাচ্ছি
  জন্য জনপ্রিয় দুই দুইটা দুইটির দুটা দুটি দুটির দুটো টাকা টাকার তুলনা তুমি থেকে দরকার দাম দামে দামের দাও দিন দেখান দেখাও দেখতে দেখি
  দেন নতুন নাই নেই না নাকি নিচে নীচে নিতে নিব নেব পণ্য প্রোডাক্ট পারি পাওয়া প্রথম প্রথমটা বাজেট
  বাজেটে বিক্রি বেশি বলুন ভালো ভাই ভিতরে ভেতরে মধ্যে যোগ যায় লাগবে সব সবচেয়ে সস্তা সস্তায় স্টকে হবে
  হাজার উপরে ওপরে
  `
    .normalize("NFC")
    .trim()
    .split(/\s+/)
);

export function readShoppingQuery(message: string) {
  const words = normaliseDigits(message)
    .toLowerCase()
    // Bangla's vowel signs are marks, not letters, and its conjuncts need the
    // two joiners. Stripping either turns "কেটলি" into fragments that match
    // nothing, which is what this line used to do.
    .replace(/[^\p{L}\p{N}\p{M}\u200c\u200d\s-]/gu, " ")
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 1 && !QUERY_STOP_WORDS.has(word.normalize("NFC")) && !/^[\d-]+k?$/.test(word)
    );

  // Everything was scaffolding — "show me something cheap" — which is a real
  // request for the shop's own best sellers rather than a search for nothing.
  return words.slice(0, 8).join(" ").trim();
}

/** The two things being compared, in the shopper's words: "X or Y", "X vs Y", "X আর Y". */
export function readComparedQueries(message: string) {
  const parts = normalise(message)
    .split(/\s+(?:or|vs\.?|versus|and|with|naki|ar|ebong|নাকি|আর|এবং|ও)\s+|\s*[,&]\s*/u)
    .map(readShoppingQuery)
    .filter(Boolean);

  return parts.length >= 2 ? parts.slice(0, 4) : [];
}

/**
 * What a Bangladeshi shopper calls things, in the English most catalogues are
 * titled in. Tried only after their own words found nothing, so a shop whose
 * titles are in Bangla is searched in Bangla.
 */
const PRODUCT_WORDS = new Map<string, string>(
  (
    [
      ["bag", "ব্যাগ"],
      ["saree", "শাড়ি শাড়ী sharee shari sari"],
      ["shirt", "শার্ট"],
      ["t-shirt", "টিশার্ট টি-শার্ট গেঞ্জি genji tshirt"],
      ["pant", "প্যান্ট"],
      ["jeans", "জিন্স"],
      ["panjabi", "পাঞ্জাবি পাঞ্জাবী punjabi"],
      ["dress", "জামা ড্রেস পোশাক jama poshak"],
      ["kurti", "কুর্তি কুর্তা"],
      ["three piece", "থ্রিপিস থ্রি-পিস"],
      ["jacket", "জ্যাকেট"],
      ["shoe", "জুতা জুতো juta juta jota"],
      ["sandal", "স্যান্ডেল স্যান্ডাল"],
      ["sneakers", "স্নিকার স্নিকার্স কেডস keds"],
      ["watch", "ঘড়ি ঘড়ি ghori"],
      ["sunglasses", "চশমা সানগ্লাস chosma choshma"],
      ["jewelry", "গহনা গয়না জুয়েলারি gohona goyna"],
      ["necklace", "নেকলেস হার"],
      ["earrings", "দুল কানের দুল"],
      ["ring", "আংটি angti"],
      ["bracelet", "ব্রেসলেট চুড়ি churi"],
      ["belt", "বেল্ট"],
      ["wallet", "মানিব্যাগ ওয়ালেট"],
      ["cap", "টুপি ক্যাপ tupi"],
      ["doll", "পুতুল putul"],
      ["toy", "খেলনা khelna"],
      ["perfume", "পারফিউম আতর sugondhi"],
      ["cream", "ক্রিম"],
      ["lipstick", "লিপস্টিক"],
      ["headphone", "হেডফোন ইয়ারফোন"],
      ["mobile", "মোবাইল ফোন"],
      ["charger", "চার্জার"],
      ["leather", "চামড়া চামড়ার chamra chamrar"],
      ["men", "ছেলেদের পুরুষদের chele cheleder"],
      ["women", "মেয়েদের মহিলাদের meye meyeder"],
      ["kids", "বাচ্চাদের শিশুদের baccha bacchader"],
      ["black", "কালো kalo"],
      ["white", "সাদা shada sada"],
      ["red", "লাল lal"],
      ["blue", "নীল nil"],
      ["green", "সবুজ shobuj sobuj"]
    ] as const
  ).flatMap(([english, words]) =>
    words.split(" ").map((word) => [word.normalize("NFC"), english] as const)
  )
);

/** Longest first, so "গুলো" is not left as "গু" by taking "লো". */
const BANGLA_ENDINGS = ["গুলোর", "গুলো", "গুলি", "টার", "টির", "টা", "টি", "ের", "ে", "র"];

/** The query in the catalogue's English, or null when no word of it is known. */
export function translateShoppingQuery(query: string) {
  let known = false;
  const words = query
    .normalize("NFC")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => {
      const english = PRODUCT_WORDS.get(word) ?? PRODUCT_WORDS.get(stem(word));

      known ||= english !== undefined;

      return english ?? word;
    })
    // A word with no translation cannot match an English title, and keeping it
    // would only ask the search for something that is not there.
    .filter((word) => !/[\u0980-\u09ff]/.test(word));

  return known ? words.join(" ") : null;
}

function stem(word: string) {
  const ending = BANGLA_ENDINGS.find(
    (suffix) => word.length > suffix.length + 2 && word.endsWith(suffix)
  );

  return ending ? word.slice(0, -ending.length) : word;
}
