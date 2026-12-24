import { formatDueAmount } from "../campaigns/campaign-due";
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
 * never told a balance the shop's own pages disagree with. The copy is plain
 * ASCII, which keeps it to one 160-character message; a Bangla letter anywhere
 * would make it a 70-character Unicode one and double what it costs.
 */

/** Past this a store name is cut, so a long one cannot push the text into a second message. */
export const SALE_SMS_STORE_NAME_MAX = 24;

/** One GSM-7 message. Past it the gateway bills two. */
export const SALE_SMS_SEGMENT = 160;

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
 * The receipt. What was paid is named only when something was, and what is
 * due only when something is; a customer who also owes on earlier sales is
 * told their total, which is the number they will actually be asked for.
 */
export function saleCompleteSms(input: {
  currency: string;
  /** Everything the customer owes the shop now, this sale included. */
  customerDueCents: number;
  dueCents: number;
  paidCents: number;
  saleNumber: string;
  storeName: string;
  totalCents: number;
}) {
  const money = (cents: number) => formatDueAmount(cents, input.currency);
  const parts = [`total ${money(input.totalCents)}`];

  if (input.dueCents > 0) {
    if (input.paidCents > 0) {
      parts.push(`paid ${money(input.paidCents)}`);
    }

    parts.push(`due ${money(input.dueCents)}`);
  } else {
    parts.push("paid in full");
  }

  const store = saleSmsStoreName(input.storeName);
  const owesElsewhere = owesOnOtherSales(input.customerDueCents, input.dueCents);
  const sentence = `${input.saleNumber}: ${parts.join(", ")}.`;

  return oneMessage(
    sentences(
      `Thank you for shopping at ${store}.`,
      sentence,
      owesElsewhere ? `Your total due: ${money(input.customerDueCents)}.` : ""
    ),
    sentences(
      `${store} ${sentence}`,
      owesElsewhere ? `Total due: ${money(input.customerDueCents)}.` : ""
    )
  );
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
