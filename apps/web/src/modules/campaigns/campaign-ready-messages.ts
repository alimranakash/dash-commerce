import { DUE_REMINDER_MESSAGES, type MessageLanguage } from "./campaign-language";

/**
 * Messages written for the seller to send as they are, in Bangla and English.
 *
 * None of them states a discount or a date. An offer says "a special discount"
 * and gives `{{coupon_code}}`, so what it is worth is whatever the attached
 * coupon really gives, and a campaign with no coupon attached refuses to send:
 * a ready message can never promise something nobody set up. The English ones
 * fit one SMS and the Bangla ones two.
 */
export type ReadyMessage = {
  id: string;
  label: string;
  text: Record<MessageLanguage, string>;
  /** When it is worth sending, in a few words. */
  when: string;
};

export const READY_MESSAGES: ReadyMessage[] = [
  {
    id: "new-stock",
    label: "New products in stock",
    text: {
      bn: "প্রিয় {{name}}, {{store_name}}-এ নতুন পণ্য এসেছে! স্টক শেষ হওয়ার আগেই দেখে নিন। ধন্যবাদ।",
      en: "Hi {{name}}, new products have just arrived at {{store_name}}! Come and see them before they sell out. Thank you."
    },
    when: "When new stock comes in"
  },
  {
    id: "new-stock-offer",
    label: "New products with an offer",
    text: {
      bn: "প্রিয় {{name}}, {{store_name}}-এ নতুন পণ্য এসেছে! {{coupon_code}} কোড দিয়ে কিনলে পাবেন বিশেষ ছাড়।",
      en: "Hi {{name}}, new products are in at {{store_name}}! Use code {{coupon_code}} to get a special discount."
    },
    when: "New stock you want to sell quickly"
  },
  {
    id: "eid-offer",
    label: "Eid offer",
    text: {
      bn: "ঈদ মোবারক {{name}}! ঈদের কেনাকাটায় {{store_name}}-এ {{coupon_code}} কোড দিয়ে নিন বিশেষ ছাড়।",
      en: "Hi {{name}}, Eid Mubarak! Enjoy a special Eid discount at {{store_name}} with code {{coupon_code}}."
    },
    when: "One or two weeks before Eid"
  },
  {
    id: "eid-greeting",
    label: "Eid greeting",
    text: {
      bn: "প্রিয় {{name}}, {{store_name}}-এর পক্ষ থেকে আপনাকে ও আপনার পরিবারকে জানাই ঈদ মোবারক!",
      en: "Hi {{name}}, Eid Mubarak to you and your family from all of us at {{store_name}}!"
    },
    when: "On Eid day, with no offer"
  },
  {
    id: "boishakh-offer",
    label: "Pohela Boishakh offer",
    text: {
      bn: "শুভ নববর্ষ {{name}}! পহেলা বৈশাখ উপলক্ষে {{store_name}}-এ {{coupon_code}} কোড দিয়ে নিন বিশেষ ছাড়।",
      en: "Hi {{name}}, Shubho Noboborsho! Get a special Boishakh discount at {{store_name}} with code {{coupon_code}}."
    },
    when: "The week of 14 April"
  },
  {
    id: "puja-offer",
    label: "Durga Puja offer",
    text: {
      bn: "প্রিয় {{name}}, শারদীয় শুভেচ্ছা! পূজার কেনাকাটায় {{store_name}}-এ {{coupon_code}} কোড দিয়ে নিন বিশেষ ছাড়।",
      en: "Hi {{name}}, happy Durga Puja! Get a special Puja discount at {{store_name}} with code {{coupon_code}}."
    },
    when: "The weeks before Durga Puja"
  },
  {
    id: "new-year-offer",
    label: "New Year offer",
    text: {
      bn: "হ্যাপি নিউ ইয়ার {{name}}! নতুন বছরে {{store_name}}-এ {{coupon_code}} কোড দিয়ে নিন বিশেষ ছাড়।",
      en: "Hi {{name}}, Happy New Year! Start it with a special discount at {{store_name}}. Use code {{coupon_code}}."
    },
    when: "The first week of January"
  },
  {
    id: "special-day-offer",
    label: "Special day offer",
    text: {
      bn: "প্রিয় {{name}}, বিশেষ দিন উপলক্ষে {{store_name}}-এ চলছে অফার! {{coupon_code}} কোড দিয়ে নিন বিশেষ ছাড়।",
      en: "Hi {{name}}, we are celebrating a special day at {{store_name}}! Use code {{coupon_code}} to get a special discount."
    },
    when: "Any other day, such as your shop's anniversary"
  },
  {
    id: "win-back",
    label: "We miss you",
    text: {
      bn: "প্রিয় {{name}}, অনেক দিন আপনাকে দেখি না! {{store_name}}-এ আবার আসুন, {{coupon_code}} কোডে আছে বিশেষ ছাড়।",
      en: "Hi {{name}}, it has been a while! Come back to {{store_name}} and use code {{coupon_code}} for a special discount."
    },
    when: "Customers who have stopped buying"
  }
];

export function findReadyMessage(id: string) {
  return READY_MESSAGES.find((message) => message.id === id) ?? null;
}

export function needsCoupon(body: string) {
  return body.includes("{{coupon_code}}");
}

/** The ready message this text is, unedited, in either language. */
function readyTextOf(body: string) {
  const text = body.trim();

  return (
    [DUE_REMINDER_MESSAGES, ...READY_MESSAGES.map((message) => message.text)].find(
      (candidate) => candidate.bn === text || candidate.en === text
    ) ?? null
  );
}

/** Whether replacing this text would lose anything the seller wrote. */
export function isOwnMessage(body: string) {
  return body.trim() !== "" && readyTextOf(body) === null;
}

/**
 * What the message box holds after the seller picks the other language. A
 * ready message becomes its own translation, and any message about a due gets
 * the ready-written reminder. Everything else is the seller's own words, which
 * are not guessed at, so the box starts empty.
 */
export function messageInLanguage(body: string, target: MessageLanguage) {
  const ready = readyTextOf(body);

  if (ready) {
    return ready[target];
  }

  return body.includes("{{due_amount}}") ? DUE_REMINDER_MESSAGES[target] : "";
}
