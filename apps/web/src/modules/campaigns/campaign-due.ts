import type { Prisma } from "@dash/db";
import type { AudienceRules } from "./audience.schema";
import { isBanglaText } from "./campaign-language";
import { findCampaignPlaceholders } from "./campaign-message";

/**
 * What a customer owes, for the due reminder.
 *
 * Pure, so the audience rule, the sender and `verify-sms-automations` share
 * one definition rather than three that drift.
 */

/**
 * The sales a customer still owes on: completed, with a balance left. The
 * Sales Report's "outstanding" figure is these same sales, so a reminder never
 * chases money the report does not say is owed. Drafts are not debts yet,
 * cancelled sales never were, and a returned sale's credit has already paid
 * its balance down (`dueReduction`).
 */
export function outstandingSaleWhere(storeId: string) {
  return {
    dueAmount: { gt: 0 },
    status: "COMPLETED",
    storeId
  } satisfies Prisma.SaleWhereInput;
}

/**
 * The least a recipient must still owe, in cents, for a campaign's message to
 * go out — or null when the campaign is not about dues at all.
 *
 * A campaign is a due reminder when its audience asks for people who owe
 * (`has_due`) or its message quotes `{{due_amount}}`. Either way the figure is
 * checked again as each message is sent, because the list is built minutes or
 * days earlier and a reminder sent to someone who paid in between is the one
 * message of this kind a customer is entitled to be annoyed by. The highest
 * `minDue` among the rules wins, since the rules are ANDed; with none, owing
 * anything at all (one cent) qualifies.
 */
export function campaignDueThresholdCents(body: string, rules: AudienceRules): number | null {
  const dueRules = rules.flatMap((rule) => (rule.type === "has_due" ? [rule] : []));
  const quotesDue = findCampaignPlaceholders(body).includes("due_amount");

  if (dueRules.length === 0 && !quotesDue) {
    return null;
  }

  const highest = Math.max(0, ...dueRules.map((rule) => Math.round(rule.minDue * 100)));

  return Math.max(1, highest);
}

/**
 * A due as an SMS says it: "BDT 1,250", or "BDT 1,250.50" when there are
 * paisa. The currency code rather than "৳", because one non-Latin character
 * drops the whole message to the 70-character Unicode alphabet and more than
 * doubles what an English reminder costs.
 */
export function formatDueAmount(cents: number, currency: string) {
  const whole = cents % 100 === 0;
  const amount = new Intl.NumberFormat("en", {
    maximumFractionDigits: whole ? 0 : 2,
    minimumFractionDigits: whole ? 0 : 2
  }).format(cents / 100);

  return `${currency.trim().toUpperCase() || "BDT"} ${amount}`;
}

/** The same amount in Bangla: "১,২৫০ টাকা", with paisa only when there are some. */
export function formatBanglaAmount(cents: number, currency: string) {
  const digits = cents % 100 === 0 ? 0 : 2;
  const amount = new Intl.NumberFormat("bn-BD", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits
  }).format(cents / 100);
  const code = currency.trim().toUpperCase() || "BDT";

  return `${amount} ${code === "BDT" ? "টাকা" : code}`;
}

/**
 * An amount in the language of the message it goes into, so a Bangla message
 * does not quote "BDT 1,250" and an English one is not made a dearer Unicode
 * message by a Bangla figure.
 */
export function formatDueAmountFor(message: string, cents: number, currency: string) {
  return isBanglaText(message)
    ? formatBanglaAmount(cents, currency)
    : formatDueAmount(cents, currency);
}

/** Money as whole cents, so comparing two amounts never depends on a float. */
export function moneyCents(value: { toString(): string } | null | undefined) {
  return Math.round(Number(value?.toString() ?? "0") * 100) || 0;
}
