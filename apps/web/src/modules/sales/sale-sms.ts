import { formatBanglaAmount, formatDueAmount, formatDueAmountFor } from "../campaigns/campaign-due";
import type { SaleStatus } from "./sale.schema";

/**
 * The texts a counter customer gets: a receipt when their sale is completed,
 * and a note when they later pay off what they owed.
 *
 * Pure, so the sender, the sale form and `verify-sale-sms` share one copy of
 * the wording and of the rule for when a sale has just been completed.
 *
 * Every amount is the sale's stored figure, never re-added here, and the due is
 * the same "owed" the due reminder and the Sales Report use, so a customer is
 * never told a balance the shop's own pages disagree with.
 *
 * The receipt is in Bangla, which is sent as Unicode: 67 characters to a part
 * instead of 160, so it is written to fit three, and two when there is little
 * to say. The payment note is still plain ASCII and one part.
 */

/** Past this a store name is cut, so a long one cannot push the text into a second message. */
export const SALE_SMS_STORE_NAME_MAX = 24;

/** One GSM-7 message. Past it the gateway bills two. */
export const SALE_SMS_SEGMENT = 160;

/** Three joined Unicode parts, which is what a Bangla receipt is allowed to cost. */
export const SALE_SMS_BANGLA_MAX = 201;

/**
 * The store's name, cut at a word where it can be. No ellipsis: the copy puts
 * its own full stop or colon after the name, and "House an..:" reads worse
 * than "House and".
 */
export function saleSmsStoreName(name: string) {
  const clean = name.replace(/\s+/g, " ").trim();

  if (clean.length <= SALE_SMS_STORE_NAME_MAX) {
    return clean;
  }

  const cut = clean.slice(0, SALE_SMS_STORE_NAME_MAX);
  const midWord = clean.charAt(SALE_SMS_STORE_NAME_MAX) !== " ";
  const lastSpace = cut.lastIndexOf(" ");
  const kept = midWord && lastSpace >= SALE_SMS_STORE_NAME_MAX / 2 ? cut.slice(0, lastSpace) : cut;

  return kept.replace(/[\s.,:;!?-]+$/, "");
}

/**
 * The friendly wording while it fits in one message, otherwise the same facts
 * said shorter — only a long store name with amounts in the lakhs gets there.
 */
function oneMessage(friendly: string, compact: string) {
  return friendly.length <= SALE_SMS_SEGMENT ? friendly : compact;
}

/**
 * The receipt, in Bangla and without the sale number, which means nothing to a
 * customer. The goods' price before any discount comes first, then what came off
 * it, then the bill. The discount is named only when there was one, what was
 * paid only when something was, and what is due only when something is; a
 * customer who also owes on earlier sales is told their total, which is the
 * number they will actually be asked for.
 *
 * The figures are never dropped. When a long store name or big amounts would
 * need a fourth part, the pleasantries go instead, the last line first.
 */
export function saleCompleteSms(input: {
  currency: string;
  /** Everything the customer owes the shop now, this sale included. */
  customerDueCents: number;
  /** Everything that came off the price: the lines' own discounts and the sale's. */
  discountCents: number;
  dueCents: number;
  paidCents: number;
  /** The goods at their unit prices, before any discount. */
  priceCents: number;
  storeName: string;
  totalCents: number;
}) {
  const money = (cents: number) => formatBanglaAmount(cents, input.currency);
  const lines = [`পণ্যের মূল্য: ${money(input.priceCents)}`];

  if (input.discountCents > 0) {
    lines.push(`ডিসকাউন্ট: ${money(input.discountCents)}`);
  }

  lines.push(`মোট বিল: ${money(input.totalCents)}`);

  if (input.dueCents > 0) {
    if (input.paidCents > 0) {
      lines.push(`জমা: ${money(input.paidCents)}`);
    }

    lines.push(`বকেয়া: ${money(input.dueCents)}`);
  } else {
    lines.push("সম্পূর্ণ পরিশোধিত");
  }

  if (owesOnOtherSales(input.customerDueCents, input.dueCents)) {
    lines.push(`সর্বমোট বকেয়া: ${money(input.customerDueCents)}`);
  }

  const store = saleSmsStoreName(input.storeName);
  const thanks = `${store}-এ কেনাকাটার জন্য ধন্যবাদ! ❤`;
  const figures = lines.join("\n");
  const shortest = `${store}\n${figures}`;

  return (
    [
      `${thanks}\n\n${figures}\n\nআপনার আস্থার জন্য কৃতজ্ঞ।`,
      `${thanks}\n\n${figures}`,
      `${store}: ধন্যবাদ!\n${figures}`
    ].find((text) => text.length <= SALE_SMS_BANGLA_MAX) ?? shortest
  );
}

/** The longest receipt a seller may write, before its placeholders are filled. */
export const SALE_SMS_MESSAGE_MAX = 320;

export const SALE_SMS_PLACEHOLDERS = [
  "{name}",
  "{store}",
  "{price}",
  "{discount}",
  "{total}",
  "{paid}",
  "{due}",
  "{total_due}"
] as const;

/** The built-in receipt written with placeholders, for a seller to start from. */
export const SALE_SMS_STARTER = [
  "{store}-এ কেনাকাটার জন্য ধন্যবাদ! ❤",
  "",
  "পণ্যের মূল্য: {price}",
  "ডিসকাউন্ট: {discount}",
  "মোট বিল: {total}",
  "জমা: {paid}",
  "বকেয়া: {due}",
  "",
  "আপনার আস্থার জন্য কৃতজ্ঞ।"
].join("\n");

/**
 * The seller's own receipt, or the built-in one when they have written none.
 *
 * A line whose only placeholder is an amount that does not apply — a discount on
 * a sale without one, a due on a sale paid in full, a payment on one with
 * nothing paid, a total due when no other sale owes — is left out, so one
 * message serves every kind of sale and nobody is texted "Due: 0". A message
 * that would be left with nothing keeps its lines.
 *
 * Amounts follow the message's own language, so an English one is not turned
 * into a dearer Unicode message by a Bangla figure. Placeholders are filled in
 * one pass: a customer whose name contains one is texted it as written.
 */
export function saleReceiptSms(
  input: Parameters<typeof saleCompleteSms>[0] & { customerName: string; message: string | null }
) {
  const template = input.message?.replace(/\r\n?/g, "\n").trim();

  if (!template) {
    return saleCompleteSms(input);
  }

  const money = (cents: number, currency: string) => formatDueAmountFor(template, cents, currency);
  const values: Record<string, string> = {
    discount: money(Math.max(input.discountCents, 0), input.currency),
    due: money(Math.max(input.dueCents, 0), input.currency),
    name: input.customerName.replace(/\s+/g, " ").trim(),
    paid: money(input.paidCents, input.currency),
    price: money(input.priceCents, input.currency),
    store: input.storeName.replace(/\s+/g, " ").trim(),
    total: money(input.totalCents, input.currency),
    total_due: money(Math.max(input.customerDueCents, 0), input.currency)
  };
  const notApplicable: Record<string, boolean> = {
    discount: input.discountCents <= 0,
    due: input.dueCents <= 0,
    paid: input.paidCents <= 0,
    total_due: !owesOnOtherSales(input.customerDueCents, input.dueCents)
  };
  const placeholder = /\{(name|store|price|discount|total_due|total|paid|due)\}/gi;
  const lines = template.split("\n");
  const kept = lines.filter((line) => {
    const keys = [...line.matchAll(placeholder)].map((match) => match[1]!.toLowerCase());

    return keys.length !== 1 || !notApplicable[keys[0]!];
  });

  return (kept.some((line) => line.trim()) ? kept : lines)
    .join("\n")
    .replace(placeholder, (token, key: string) => values[key.toLowerCase()] ?? token)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * What the receipt calls the price and the discount, from the sale's stored
 * lines. `Sale.subtotal` is already less the lines' own discounts, so the price is
 * read from the lines, and a discount given on a line counts beside the sale's.
 */
export function saleSmsPriceCents(
  saleDiscountCents: number,
  items: ReadonlyArray<{ discountCents: number; quantity: number; unitPriceCents: number }>
) {
  return {
    discountCents: items.reduce((sum, item) => sum + item.discountCents, saleDiscountCents),
    priceCents: items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0)
  };
}

/** A payment taken on a sale that still owed: what came in, and what is left. */
export function salePaymentSms(input: {
  amountCents: number;
  currency: string;
  /** Everything the customer owes the shop after this payment. */
  customerDueCents: number;
  /** What this sale still owes after this payment. */
  dueCents: number;
  saleNumber: string;
  storeName: string;
}) {
  const money = (cents: number) => formatDueAmount(cents, input.currency);
  const store = saleSmsStoreName(input.storeName);
  const owesElsewhere = owesOnOtherSales(input.customerDueCents, input.dueCents);
  const received = `${money(input.amountCents)} for ${input.saleNumber}.`;

  return oneMessage(
    sentences(
      `${store}: we received ${received}`,
      input.dueCents > 0 ? `Still due on it: ${money(input.dueCents)}.` : "It is now paid in full.",
      owesElsewhere ? `Your total due: ${money(input.customerDueCents)}.` : "",
      "Thank you!"
    ),
    sentences(
      `${store}: received ${received}`,
      input.dueCents > 0 ? `Due on it: ${money(input.dueCents)}.` : "Paid in full.",
      owesElsewhere ? `Total due: ${money(input.customerDueCents)}.` : ""
    )
  );
}

/**
 * The customer's total is said only when other sales owe too: otherwise it
 * would only repeat the sale's own due.
 */
function owesOnOtherSales(customerDueCents: number, saleDueCents: number) {
  return customerDueCents > Math.max(saleDueCents, 0);
}

function sentences(...parts: string[]) {
  return parts.filter(Boolean).join(" ");
}

/**
 * Whether saving moved the sale into Completed, which is the one moment the
 * receipt goes out. A new sale has no status before (`null`). An edit of a sale
 * that was already completed sends nothing, or fixing a typo would text the
 * customer again; a returned sale is never "completed" by an edit either.
 */
export function saleJustCompleted(before: SaleStatus | null, after: SaleStatus) {
  return after === "COMPLETED" && before !== "COMPLETED" && before !== "RETURNED";
}

/** The sale form's box and the payment box, by field name. */
export type SaleSmsField = "paymentSms" | "saleSms";

/**
 * The cashier's own say on one sale. The form posts `<field>Shown` beside the
 * box, so an unticked box means no; a form that did not show the box at all
 * leaves it to the store's switch, which the sender checks anyway.
 */
export function cashierWantsSaleSms(
  form: { get(name: string): FormDataEntryValue | null },
  field: SaleSmsField
) {
  return form.get(`${field}Shown`) === "1" ? form.get(field) === "on" : true;
}
