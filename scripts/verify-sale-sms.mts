/**
 * Counter-sale SMS check.
 *
 * There is no test runner in this repo, so this is the executable check for the
 * texts a counter customer gets — a receipt when their sale is completed, and a
 * note when they later pay off a due — without a database and without sending
 * anything.
 *
 * Covers:
 * - the wording: total and "paid in full", or paid and due; the customer's total
 *   due only when other sales owe too; plain ASCII and one 160-character message
 *   even with a long store name and big amounts;
 * - when a sale counts as "just completed": a new completed sale and a draft
 *   completed later do, an edit of a completed or returned sale does not;
 * - the cashier's box: unticked means no, a form without the box leaves it to
 *   the store's switch;
 * - the wiring: both switches stored off by default and under the master switch,
 *   the plan re-read, the phone normalised, the due read through the same
 *   definition as the due reminder, the send only after the sale commits and
 *   after the response, never inside the sale's transaction, and never throwing.
 *
 * Run with: npm run verify:sale-sms
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cashierWantsSaleSms,
  saleCompleteSms,
  saleJustCompleted,
  salePaymentSms,
  saleSmsStoreName
} from "../apps/web/src/modules/sales/sale-sms";
import type { SaleStatus } from "../apps/web/src/modules/sales/sale.schema";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const isAscii = (text: string) => [...text].every((char) => char.charCodeAt(0) < 128);

console.log("\nReceipt wording");
{
  const paid = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 0,
    dueCents: 0,
    paidCents: 150_000,
    saleNumber: "SALE-000012",
    storeName: "Worzen",
    totalCents: 150_000
  });
  check(
    "a sale paid in full says so and names no due",
    paid === "Thank you for shopping at Worzen. SALE-000012: total BDT 1,500, paid in full.",
    paid
  );

  const owing = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 50_000,
    dueCents: 50_000,
    paidCents: 100_000,
    saleNumber: "SALE-000012",
    storeName: "Worzen",
    totalCents: 150_000
  });
  check(
    "a part-paid sale names the total, what was paid and what is due",
    owing ===
      "Thank you for shopping at Worzen. SALE-000012: total BDT 1,500, paid BDT 1,000, due BDT 500.",
    owing
  );
  check(
    "…and does not repeat the due as a total when nothing else is owed",
    !owing.includes("total due")
  );

  const unpaid = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 150_000,
    dueCents: 150_000,
    paidCents: 0,
    saleNumber: "SALE-000013",
    storeName: "Worzen",
    totalCents: 150_000
  });
  check(
    "a sale with nothing paid names the due without a 'paid BDT 0'",
    unpaid === "Thank you for shopping at Worzen. SALE-000013: total BDT 1,500, due BDT 1,500.",
    unpaid
  );

  const older = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 125_000,
    dueCents: 50_000,
    paidCents: 100_000,
    saleNumber: "SALE-000014",
    storeName: "Worzen",
    totalCents: 150_000
  });
  check(
    "a customer who owes on other sales too is told their total due",
    older.endsWith("due BDT 500. Your total due: BDT 1,250."),
    older
  );

  const paidButOwesElsewhere = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 75_000,
    dueCents: 0,
    paidCents: 150_000,
    saleNumber: "SALE-000015",
    storeName: "Worzen",
    totalCents: 150_000
  });
  check(
    "a sale paid in full still reminds a customer who owes on earlier ones",
    paidButOwesElsewhere.endsWith("paid in full. Your total due: BDT 750."),
    paidButOwesElsewhere
  );

  const paisa = saleCompleteSms({
    currency: "bdt",
    customerDueCents: 12_550,
    dueCents: 12_550,
    paidCents: 10_000,
    saleNumber: "SALE-000016",
    storeName: "Worzen",
    totalCents: 22_550
  });
  check(
    "paisa are printed only when there are some",
    paisa.includes("total BDT 225.50") && paisa.includes("paid BDT 100,"),
    paisa
  );
}

console.log("\nPayment wording");
{
  const partial = salePaymentSms({
    amountCents: 50_000,
    currency: "BDT",
    customerDueCents: 25_000,
    dueCents: 25_000,
    saleNumber: "SALE-000012",
    storeName: "Worzen"
  });
  check(
    "a part payment names what came in and what is still due on the sale",
    partial === "Worzen: we received BDT 500 for SALE-000012. Still due on it: BDT 250. Thank you!",
    partial
  );

  const settled = salePaymentSms({
    amountCents: 25_000,
    currency: "BDT",
    customerDueCents: 0,
    dueCents: 0,
    saleNumber: "SALE-000012",
    storeName: "Worzen"
  });
  check(
    "the payment that settles a sale says it is paid in full",
    settled === "Worzen: we received BDT 250 for SALE-000012. It is now paid in full. Thank you!",
    settled
  );

  const elsewhere = salePaymentSms({
    amountCents: 25_000,
    currency: "BDT",
    customerDueCents: 75_000,
    dueCents: 0,
    saleNumber: "SALE-000012",
    storeName: "Worzen"
  });
  check(
    "…and names the total still owed on other sales",
    elsewhere.includes("It is now paid in full. Your total due: BDT 750. Thank you!"),
    elsewhere
  );
}

console.log("\nOne plain message");
{
  const longName = "Worzen Fashion House and Lifestyle Store of Dhaka";
  const name = saleSmsStoreName(longName);
  check(
    "a long store name is cut to 24 characters, at a word",
    name === "Worzen Fashion House and",
    name
  );
  const midWord = saleSmsStoreName("Worzen Fashion Housewares Collection");
  check("a cut that would split a word stops before it", midWord === "Worzen Fashion", midWord);
  check(
    "a cut leaves no dangling punctuation",
    saleSmsStoreName("Worzen Fashion House, and More") === "Worzen Fashion House"
  );
  check(
    "a short store name is left alone, spaces tidied",
    saleSmsStoreName("  Worzen   Fashion ") === "Worzen Fashion"
  );

  // A big but real counter sale keeps the friendly wording.
  const bigSale = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 3_500_000,
    dueCents: 2_500_000,
    paidCents: 10_000_000,
    saleNumber: "SALE-000123",
    storeName: longName,
    totalCents: 12_500_000
  });
  check(
    `a sale in the lakhs with a long name keeps the friendly wording (${bigSale.length} characters)`,
    bigSale.startsWith("Thank you for shopping at Worzen Fashion House and.") &&
      bigSale.length <= 160,
    bigSale
  );

  const worstReceipt = saleCompleteSms({
    currency: "BDT",
    customerDueCents: 9_999_999_999,
    dueCents: 999_999_999,
    paidCents: 999_999_999,
    saleNumber: "SALE-1766543210123",
    storeName: longName,
    totalCents: 1_999_999_998
  });
  const worstPayment = salePaymentSms({
    amountCents: 999_999_999,
    currency: "BDT",
    customerDueCents: 9_999_999_999,
    dueCents: 999_999_999,
    saleNumber: "SALE-1766543210123",
    storeName: longName
  });

  for (const [label, text] of [
    ["receipt", worstReceipt],
    ["payment", worstPayment]
  ] as const) {
    check(
      `the ${label} stays one message at its longest (${text.length} characters)`,
      text.length <= 160,
      text
    );
    check(`the ${label} is plain ASCII, so it is not billed as Unicode`, isAscii(text), text);
  }

  check(
    "the shorter receipt still says every figure",
    worstReceipt.includes("total BDT 19,999,999.98") &&
      worstReceipt.includes("paid BDT 9,999,999.99") &&
      worstReceipt.includes("due BDT 9,999,999.99") &&
      worstReceipt.includes("Total due: BDT 99,999,999.99"),
    worstReceipt
  );
  const hugePayment = salePaymentSms({
    amountCents: 99_999_999_999,
    currency: "BDT",
    customerDueCents: 999_999_999_999,
    dueCents: 99_999_999_999,
    saleNumber: "SALE-1766543210123",
    storeName: longName
  });
  check(
    `a payment past one message falls back to the shorter wording (${hugePayment.length} characters)`,
    hugePayment.length <= 160 &&
      hugePayment.includes("received BDT 999,999,999.99") &&
      hugePayment.includes("Due on it: BDT 999,999,999.99") &&
      hugePayment.includes("Total due: BDT 9,999,999,999.99"),
    hugePayment
  );
}

console.log("\nWhen a sale has just been completed");
{
  const cases: Array<[SaleStatus | null, SaleStatus, boolean, string]> = [
    [null, "COMPLETED", true, "a new sale saved as completed"],
    [null, "DRAFT", false, "a new draft"],
    [null, "CANCELLED", false, "a new sale saved as cancelled"],
    ["DRAFT", "COMPLETED", true, "a draft completed later"],
    ["CANCELLED", "COMPLETED", true, "a voided sale completed again"],
    ["COMPLETED", "COMPLETED", false, "an edit of a completed sale"],
    ["RETURNED", "COMPLETED", false, "a returned sale saved as completed"],
    ["COMPLETED", "DRAFT", false, "a completed sale moved back to draft"],
    ["DRAFT", "DRAFT", false, "a draft saved again"]
  ];

  for (const [before, after, expected, label] of cases) {
    check(
      `${label}: ${expected ? "texts" : "does not text"}`,
      saleJustCompleted(before, after) === expected
    );
  }
}

console.log("\nThe cashier's box");
{
  const form = (entries: Record<string, string>) => ({
    get: (name: string) => entries[name] ?? null
  });

  check(
    "ticked: sends",
    cashierWantsSaleSms(form({ saleSms: "on", saleSmsShown: "1" }), "saleSms")
  );
  check("unticked: does not send", !cashierWantsSaleSms(form({ saleSmsShown: "1" }), "saleSms"));
  check("no box on the form: the store's switch decides", cashierWantsSaleSms(form({}), "saleSms"));
  check(
    "the payment box is read by its own name",
    !cashierWantsSaleSms(form({ paymentSmsShown: "1", saleSms: "on" }), "paymentSms") &&
      cashierWantsSaleSms(form({ paymentSms: "on", paymentSmsShown: "1" }), "paymentSms")
  );
}

console.log("\nWiring");
{
  const schema = read("packages/db/prisma/schema.prisma");
  const settingModel = schema.slice(schema.indexOf("model StoreMessagingSetting {"));
  const settingBody = settingModel.slice(0, settingModel.indexOf("\n}"));
  check(
    "both switches are stored, off by default",
    /saleCompleteEnabled\s+Boolean\s+@default\(false\)/.test(settingBody) &&
      /salePaymentEnabled\s+Boolean\s+@default\(false\)/.test(settingBody)
  );

  const messaging = read("apps/web/src/modules/notifications/store-messaging.service.ts");
  const switches = messaging.slice(
    messaging.indexOf("export async function getStoreSaleSmsSwitches")
  );
  check(
    "each switch counts only under the master switch",
    switches.includes("record?.smsEnabled && record.saleCompleteEnabled") &&
      switches.includes("record?.smsEnabled && record.salePaymentEnabled")
  );

  const settingsAction = read("apps/web/src/modules/notifications/store-messaging.actions.ts");
  check(
    "the settings form saves both switches",
    settingsAction.includes('checked(formData, "saleCompleteEnabled")') &&
      settingsAction.includes('checked(formData, "salePaymentEnabled")')
  );
  const settingsForm = read("apps/web/src/modules/notifications/components/store-sms-settings.tsx");
  check(
    "Settings > SMS shows both switches",
    settingsForm.includes('name="saleCompleteEnabled"') &&
      settingsForm.includes('name="salePaymentEnabled"')
  );

  const types = read("apps/web/src/modules/notifications/notifications.types.ts");
  check(
    "each text has its own template key in the delivery log",
    types.includes('| "sale_complete"') && types.includes('| "sale_payment"')
  );

  const sender = read("apps/web/src/modules/sales/sale-sms.service.ts");
  check(
    "the plan is re-read before offering or sending",
    sender.includes('hasPlanFeature(storeId, "sms_notifications")')
  );
  check(
    "the phone is normalised, and a walk-in is never texted",
    sender.includes("normalizeBangladeshPhone(") && sender.includes("!sale.customerId || !phone")
  );
  check(
    "the total due is the due reminder's definition of owing",
    sender.includes("outstandingSaleWhere(storeId)") &&
      sender.includes("customerId: sale.customerId")
  );
  check(
    "the sale is read back scoped by its store",
    sender.includes("where: { id: saleId, storeId }")
  );
  check(
    "a receipt goes only for a sale still completed",
    sender.includes('sale.status !== "COMPLETED"')
  );
  check(
    "both senders swallow every failure",
    (sender.match(/\} catch \(error\) \{\n\s+console\.error/g) ?? []).length === 2
  );
  check(
    "each sender is under its own switch",
    sender.includes("(await getSaleSmsOffer(store.id)).complete") &&
      sender.includes("(await getSaleSmsOffer(store.id)).payment")
  );

  const service = read("apps/web/src/modules/sales/sale.service.ts");
  check(
    "nothing in the sale service sends a text (it would run inside the transaction)",
    !service.includes("sendSale") && !service.includes("sendSms")
  );
  check(
    "an edit reports the status it had before",
    service.includes("previousStatus: existing.status")
  );
  check(
    "a payment reports the amount it took",
    service.includes("return { amountCents, dueCents: remainingCents, paidCents }")
  );

  const actions = read("apps/web/src/modules/sales/sale.actions.ts");
  const create = actions.slice(
    actions.indexOf("export async function createSaleFormAction"),
    actions.indexOf("export async function updateSaleFormAction")
  );
  const update = actions.slice(
    actions.indexOf("export async function updateSaleFormAction"),
    actions.indexOf("export async function voidSaleAction")
  );
  const payment = actions.slice(
    actions.indexOf("export async function recordSalePaymentFormAction"),
    actions.indexOf("export type SaleCustomerResult")
  );

  for (const [label, body, call] of [
    ["a new sale", create, "after(() => sendSaleCompleteSms("],
    ["an edited sale", update, "after(() => sendSaleCompleteSms("],
    ["a payment", payment, "after(() => sendSalePaymentSms("]
  ] as const) {
    const sent = body.indexOf(call);
    const caught = body.indexOf("} catch (error) {");
    check(
      `${label} texts after the response, once the save has committed`,
      sent > caught && caught > 0,
      label
    );
  }

  check(
    "a new sale and an edit text only on completing, and only if the cashier left the box ticked",
    create.includes(
      'saleJustCompleted(null, sale.status) && cashierWantsSaleSms(formData, "saleSms")'
    ) &&
      update.includes("completedNow = saleJustCompleted(sale.previousStatus, sale.status)") &&
      update.includes('completedNow && cashierWantsSaleSms(formData, "saleSms")')
  );
  check(
    "a payment texts only if the cashier left its box ticked",
    payment.includes('cashierWantsSaleSms(formData, "paymentSms")')
  );

  const form = read("apps/web/src/modules/sales/components/sale-form.tsx");
  check(
    "the sale form offers the box only on the save that completes the sale",
    form.includes("smsOffer && saleJustCompleted(sale?.status ?? null, status)") &&
      form.includes('name="saleSmsShown"') &&
      form.includes('name="saleSms"')
  );
  const paymentForm = read("apps/web/src/modules/sales/components/sale-payment-form.tsx");
  check(
    "the payment box posts its marker beside it",
    paymentForm.includes('name="paymentSmsShown"') && paymentForm.includes('name="paymentSms"')
  );

  const salePage = read("apps/web/src/app/dashboard/sales/[saleId]/page.tsx");
  check(
    "every completed sale that owes can take a payment, not only a locked one",
    salePage.includes('owed && (sale.status === "COMPLETED" || sale.status === "RETURNED")') &&
      salePage.includes("{takesPayment ? (")
  );
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
