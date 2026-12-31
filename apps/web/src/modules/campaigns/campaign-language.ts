/**
 * The language a campaign message is written in: Bangla or English.
 *
 * Read from the text itself, never stored beside it. A saved choice could
 * disagree with what the seller went on to type; the words cannot, and they are
 * what decides how the amount and a missing name are filled in.
 */
export type MessageLanguage = "bn" | "en";

const BANGLA = /[\u0980-\u09ff]/;

export function isBanglaText(text: string) {
  return BANGLA.test(text);
}

/** Null when nothing but placeholders, digits or punctuation is written yet. */
export function messageLanguage(body: string): MessageLanguage | null {
  if (isBanglaText(body)) {
    return "bn";
  }

  return /[a-z]/i.test(body.replace(/\{\{[^}]*\}\}/g, "")) ? "en" : null;
}

/**
 * The ready-written due reminder. The English one fits one SMS; the Bangla one
 * is Unicode and is written to fit two.
 */
export const DUE_REMINDER_MESSAGES: Record<MessageLanguage, string> = {
  bn: "প্রিয় {{name}}, {{store_name}}-এ আপনার {{due_amount}} বকেয়া আছে। অনুগ্রহ করে দ্রুত পরিশোধ করুন। ধন্যবাদ।",
  en: "Dear {{name}}, you have a due of {{due_amount}} at {{store_name}}. Please pay it at your earliest convenience. Thank you."
};

/** What an empty message box shows as an example. */
export const MESSAGE_EXAMPLES: Record<"due" | "offer", Record<MessageLanguage, string>> = {
  due: DUE_REMINDER_MESSAGES,
  offer: {
    bn: "প্রিয় {{name}}, এই সপ্তাহে {{coupon_code}} কোড ব্যবহার করে ২০% ছাড় নিন।",
    en: "Hi {{name}}, use code {{coupon_code}} for 20% off this week."
  }
};
