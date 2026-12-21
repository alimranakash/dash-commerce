/**
 * Sales returns check.
 *
 * There is no test runner in this repo, so this is the executable check for
 * /dashboard/sales/returns — items brought back from a counter sale — without
 * a database.
 *
 * Covers:
 * - what a returned unit is worth: its share of the line total, the last unit
 *   of a line taking what is left, the sale discount taken back off rounded up
 *   and the tax given back rounded down, shipping never — so returning a sale
 *   in any number of visits, with returns cancelled in between, adds up to the
 *   cent to `total - shipping`, and no partial return ever credits more than
 *   the customer paid for those goods;
 * - the credit clears what is still owed before anything is refundable, so the
 *   refunds over a sale's life never exceed what was paid for it;
 * - every refusal: more than is left, a line returned in full, a line not on
 *   the sale, a sale that is not completed, nothing chosen, a refund above
 *   what is refundable or with no method;
 * - the payment status a cleared balance implies, and loyalty earning only on
 *   the goods kept;
 * - the wiring: the sale is locked before it is read, loyalty and variant DDL
 *   are prepared before the transaction, edits and voids are refused while a
 *   return stands, "Returned" is no longer a status picked by hand, the form
 *   previews with the server's own function, and the actions are guarded.
 *
 * Run with: npm run verify:sale-returns
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  planSaleLoyalty,
  type SaleLoyaltyFacts
} from "../apps/web/src/modules/loyalty/loyalty.rules";
import {
  checkSaleRefund,
  defaultRefundMethod,
  hasReturnableUnits,
  mergeSaleReturnLines,
  moneyToCents,
  priceSaleReturn,
  returnableQuantities,
  returnedNetGoodsCents,
  salePaymentStatusFor,
  saleReturnNumber,
  toSaleReturnFacts,
  type SaleReturnFacts,
  type SaleReturnFactsReturn,
  type SaleReturnLineRequest
} from "../apps/web/src/modules/sales/sale-return";
import { createSaleReturnSchema } from "../apps/web/src/modules/sales/sale-return.schema";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

function equals(label: string, actual: unknown, expected: unknown) {
  check(label, actual === expected, `got ${String(actual)}, expected ${String(expected)}`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

type Line = { id: string; productName: string; quantity: number; totalCents: number };

function sale(
  lines: Line[],
  options: { discount?: number; due?: number; status?: string; tax?: number } = {}
): SaleReturnFacts {
  return {
    discountCents: options.discount ?? 0,
    dueCents: options.due ?? 0,
    items: lines,
    liveReturns: [],
    status: options.status ?? "COMPLETED",
    subtotalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
    taxCents: options.tax ?? 0
  };
}

/** Prices a return and, if it priced, files it on the sale as the server would: a live return, the due cleared. */
function record(facts: SaleReturnFacts, request: SaleReturnLineRequest[]) {
  const priced = priceSaleReturn(facts, request);

  if (!priced.ok) {
    throw new Error(`expected the return to price: ${priced.error}`);
  }

  const stored: SaleReturnFactsReturn = {
    discountCents: priced.discountCents,
    goodsCents: priced.goodsCents,
    lines: priced.lines.map((line) => ({
      quantity: line.quantity,
      saleItemId: line.saleItemId,
      totalCents: line.totalCents
    })),
    taxCents: priced.taxCents
  };

  return {
    facts: {
      ...facts,
      dueCents: facts.dueCents - priced.dueReductionCents,
      liveReturns: [...facts.liveReturns, stored],
      status: priced.fullyReturned ? "RETURNED" : facts.status
    },
    priced,
    stored
  };
}

const ask = (saleItemId: string, quantity: number, restock = true): SaleReturnLineRequest => ({
  quantity,
  restock,
  saleItemId
});

{
  section("a unit is worth its share of the line");
  const shirt = sale([{ id: "a", productName: "Shirt", quantity: 2, totalCents: 100_000 }]);
  const first = record(shirt, [ask("a", 1)]);

  equals("one of two 500-taka shirts is worth 500", first.priced.goodsCents, 50_000);
  equals("with nothing owed, all of it is refundable", first.priced.refundableCents, 50_000);
  check("one of two back is not the whole sale", !first.priced.fullyReturned);

  const second = record(first.facts, [ask("a", 1)]);
  equals("the second is worth the other 500", second.priced.goodsCents, 50_000);
  check("both back empties the sale", second.priced.fullyReturned);

  const thirds = sale([{ id: "a", productName: "Pens", quantity: 3, totalCents: 1_000 }]);
  const one = record(thirds, [ask("a", 1)]);
  const two = record(one.facts, [ask("a", 1)]);
  const three = record(two.facts, [ask("a", 1)]);
  equals("a third of 10.00 rounds down to 3.33", one.priced.goodsCents, 333);
  equals("the second third is 3.33 too", two.priced.goodsCents, 333);
  equals("the last unit takes what is left: 3.34", three.priced.goodsCents, 334);
  equals(
    "all three at once is exactly the line",
    record(thirds, [ask("a", 3)]).priced.goodsCents,
    1_000
  );
}

{
  section("discount back off, tax given back, shipping never");
  // 600 + 400 of goods, 100 off, 45 tax, 70 shipping: a total of 1,015.
  const lines = [
    { id: "a", productName: "Jacket", quantity: 1, totalCents: 60_000 },
    { id: "b", productName: "Cap", quantity: 2, totalCents: 40_000 }
  ];
  const facts = sale(lines, { discount: 10_000, tax: 4_500 });
  const whole = record(facts, [ask("a", 1), ask("b", 2)]);

  equals("a whole return credits total less shipping: 945", whole.priced.creditCents, 94_500);
  equals("its discount share is the whole discount", whole.priced.discountCents, 10_000);
  equals("its tax share is the whole tax", whole.priced.taxCents, 4_500);

  const jacket = record(facts, [ask("a", 1)]);
  equals("the jacket alone: 600 less 60 off plus 27 tax", jacket.priced.creditCents, 56_700);

  const cap = record(jacket.facts, [ask("b", 1)]);
  const lastCap = record(cap.facts, [ask("b", 1)]);
  equals(
    "three visits credit exactly what one would",
    jacket.priced.creditCents + cap.priced.creditCents + lastCap.priced.creditCents,
    94_500
  );
}

/** A small seeded generator, so every run walks the same "random" sales. */
function generator(seed: number) {
  let state = seed >>> 0;

  return (max: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state % max;
  };
}

{
  section("any order of returns, with cancellations, adds up to the cent");
  const random = generator(20_261_221);
  let exact = 0;
  let neverOver = 0;
  let neverNegative = 0;
  const runs = 400;

  for (let run = 0; run < runs; run += 1) {
    const lineCount = 1 + random(4);
    const lines: Line[] = Array.from({ length: lineCount }, (_, index) => ({
      id: `l${index}`,
      productName: `Item ${index}`,
      quantity: 1 + random(5),
      totalCents: 1 + random(250_000)
    }));
    const subtotal = lines.reduce((sum, line) => sum + line.totalCents, 0);
    const discount = random(subtotal + 1);
    const tax = random(20_000);
    const shipping = random(15_000);
    let facts = sale(lines, { discount, tax });
    let negative = false;
    let over = false;
    const take = (request: SaleReturnLineRequest[]) => {
      const first = facts.liveReturns.length === 0;
      const step = record(facts, request);
      const { creditCents, discountCents, goodsCents, taxCents } = step.priced;

      if ([creditCents, discountCents, goodsCents, taxCents].some((value) => value < 0))
        negative = true;
      // A first return may never credit more than its exact share of what was paid for the goods.
      if (
        first &&
        subtotal > 0 &&
        creditCents * subtotal > goodsCents * (subtotal - discount + tax)
      )
        over = true;

      facts = step.facts;
    };

    for (let visit = 0; visit < 12 && hasReturnableUnits(facts); visit += 1) {
      const remaining = returnableQuantities(facts);
      const request = lines
        .map((line) => ask(line.id, random((remaining.get(line.id) ?? 0) + 1)))
        .filter((line) => line.quantity > 0);

      if (request.length) take(request);

      // Now and then a return is cancelled: it leaves the live set, and its units can come back again.
      if (facts.liveReturns.length > 1 && random(3) === 0) {
        const cancelIndex = random(facts.liveReturns.length);

        facts = {
          ...facts,
          liveReturns: facts.liveReturns.filter((_, index) => index !== cancelIndex),
          status: "COMPLETED"
        };
      }
    }

    // Whatever is left comes back in one last visit.
    if (hasReturnableUnits(facts)) {
      const remaining = returnableQuantities(facts);

      take(
        lines
          .map((line) => ask(line.id, remaining.get(line.id) ?? 0))
          .filter((line) => line.quantity > 0)
      );
    }

    const credit = facts.liveReturns.reduce(
      (sum, item) => sum + item.goodsCents - item.discountCents + item.taxCents,
      0
    );
    const total = subtotal - discount + tax + shipping;

    if (!hasReturnableUnits(facts) && facts.status === "RETURNED" && credit === total - shipping)
      exact += 1;
    if (!over) neverOver += 1;
    if (!negative) neverNegative += 1;
  }

  equals(`all ${runs} fully returned sales credit exactly total − shipping`, exact, runs);
  equals("no first return ever credits more than its exact share", neverOver, runs);
  equals("no figure ever goes below zero", neverNegative, runs);
}

{
  section("the credit clears what is owed before anything is refunded");
  const owed = sale([{ id: "a", productName: "Saree", quantity: 2, totalCents: 100_000 }], {
    due: 40_000
  });
  const big = priceSaleReturn(owed, [ask("a", 1)]);

  check(
    "a 500 return on a sale owing 400 clears the 400 and refunds 100",
    big.ok && big.dueReductionCents === 40_000 && big.refundableCents === 10_000
  );

  const small = priceSaleReturn({ ...owed, dueCents: 80_000 }, [ask("a", 1)]);
  check(
    "a 500 return on a sale owing 800 refunds nothing and leaves 300 owed",
    small.ok && small.dueReductionCents === 50_000 && small.refundableCents === 0
  );

  // Paid nothing on 1,000; the customer brings back everything over two visits.
  let facts = sale([{ id: "a", productName: "Saree", quantity: 2, totalCents: 100_000 }], {
    due: 100_000
  });
  let refundable = 0;

  for (let visit = 0; visit < 2; visit += 1) {
    const step = record(facts, [ask("a", 1)]);
    refundable += step.priced.refundableCents;
    facts = step.facts;
  }

  equals("a customer who paid nothing is refunded nothing", refundable, 0);
  equals("and owes nothing once it is all back", facts.dueCents, 0);

  const random = generator(7);
  let within = 0;

  for (let run = 0; run < 300; run += 1) {
    const quantity = 1 + random(6);
    const lineTotal = 1 + random(300_000);
    const tax = random(10_000);
    const shipping = random(10_000);
    const total = lineTotal + tax + shipping;
    const paid = random(total + 1);
    let current = sale([{ id: "a", productName: "Thing", quantity, totalCents: lineTotal }], {
      due: total - paid,
      tax
    });
    let refunds = 0;

    while (hasReturnableUnits(current)) {
      const step = record(current, [ask("a", 1)]);
      refunds += step.priced.refundableCents;
      current = step.facts;
    }

    if (refunds <= paid) within += 1;
  }

  equals("over 300 sales, refunds never exceed what was paid", within, 300);
}

{
  section("refusals");
  const facts = sale([
    { id: "a", productName: "Shirt", quantity: 2, totalCents: 100_000 },
    { id: "b", productName: "Belt", quantity: 1, totalCents: 20_000 }
  ]);
  const over = priceSaleReturn(facts, [ask("a", 3)]);
  check(
    "three of two is refused, saying how many are left",
    !over.ok && over.error === "Only 2 of Shirt can still be returned.",
    over.ok ? "" : over.error
  );

  const afterBelt = record(facts, [ask("b", 1)]).facts;
  const again = priceSaleReturn(afterBelt, [ask("b", 1)]);
  check(
    "a line returned in full is refused",
    !again.ok && again.error === "Belt has already been returned in full."
  );

  const stranger = priceSaleReturn(facts, [ask("zzz", 1)]);
  check(
    "a line not on the sale is refused",
    !stranger.ok && /not part of this sale/.test(stranger.error)
  );

  for (const status of ["DRAFT", "CANCELLED", "RETURNED"]) {
    const refused = priceSaleReturn({ ...facts, status }, [ask("a", 1)]);
    check(`a ${status.toLowerCase()} sale takes no return`, !refused.ok);
  }

  const nothing = priceSaleReturn(facts, [ask("a", 0)]);
  check(
    "nothing chosen is refused",
    !nothing.ok && nothing.error === "Choose at least one item to return."
  );

  const merged = mergeSaleReturnLines([ask("a", 1), ask("a", 1, false), ask("b", 0)]);
  check(
    "two rows of one line are one line, restocked only if both said so, and empty rows drop",
    merged.length === 1 && merged[0]?.quantity === 2 && merged[0]?.restock === false
  );
  const doubled = priceSaleReturn(facts, [ask("a", 2), ask("a", 1)]);
  check("two rows cannot together return more than was sold", !doubled.ok);

  const priced = { refundableCents: 5_000 };
  check(
    "a refund above what is refundable is refused",
    !checkSaleRefund(priced, { amountCents: 5_001, method: "CASH" }).ok
  );
  check(
    "a refund with no method is refused",
    !checkSaleRefund(priced, { amountCents: 100, method: "NONE" }).ok
  );
  const none = checkSaleRefund(priced, { amountCents: 0, method: "BKASH" });
  check("no refund is recorded as NONE whatever was picked", none.ok && none.method === "NONE");
  const bkash = checkSaleRefund(priced, { amountCents: 5_000, method: "BKASH" });
  check("a refund up to the limit by bKash stands", bkash.ok && bkash.method === "BKASH");
  check(
    "nothing refundable refuses any refund",
    !checkSaleRefund({ refundableCents: 0 }, { amountCents: 1, method: "CASH" }).ok
  );
}

{
  section("payment status, loyalty and small rules");
  equals("nothing paid is unpaid", salePaymentStatusFor(0, 50_000), "UNPAID");
  equals("paid with nothing owed is paid", salePaymentStatusFor(60_000, 0), "PAID");
  equals("paid with some owed is partial", salePaymentStatusFor(60_000, 40_000), "PARTIAL");
  equals(
    "nothing paid and nothing owed reads unpaid, as a zero sale always did",
    salePaymentStatusFor(0, 0),
    "UNPAID"
  );

  equals(
    "loyalty stops earning on returned goods net of their discount",
    returnedNetGoodsCents([
      { discountCents: 6_000, goodsCents: 60_000 },
      { discountCents: 0, goodsCents: 10_000 }
    ]),
    64_000
  );

  const loyaltyFacts = (returnedGoodsCents?: number): SaleLoyaltyFacts => ({
    lines: [],
    member: {
      customerId: "cust_a",
      enrolledAt: new Date(2026, 0, 1),
      id: "member_a",
      suspendedAt: null
    },
    optIn: { customerId: "cust_a" },
    sale: {
      createdAt: new Date(2026, 9, 12, 10, 0),
      customerId: "cust_a",
      discount: "50.00",
      id: "sale_1",
      paymentStatus: "PAID",
      ...(returnedGoodsCents === undefined ? {} : { returnedGoodsCents }),
      saleDate: new Date(2026, 9, 12),
      status: "COMPLETED",
      subtotal: "1250.00"
    }
  });
  const context = { amountPerPoint: "100.00", live: true };
  const points = (returned?: number) =>
    planSaleLoyalty(loyaltyFacts(returned), context).writes[0]?.correction.points ?? 0;
  equals("1,200 of kept goods earns 12 points", points(), 12);
  equals("with 500 of it returned, the sale earns 7", points(50_000), 7);
  equals("with everything returned, nothing", points(120_000), 0);

  equals("cash on delivery is refunded in cash", defaultRefundMethod("COD"), "CASH");
  equals("a bKash sale is refunded by bKash", defaultRefundMethod("BKASH"), "BKASH");
  equals("money reads as cents: 12.5", moneyToCents("12.5"), 1_250);
  equals("money reads as cents: 0", moneyToCents("0"), 0);
  equals("a word is not money", moneyToCents("ten"), null);
  equals("a negative is not money", moneyToCents("-1"), null);
  equals("return numbers run SR-000001 onwards", saleReturnNumber(1), "SR-000001");

  const stored = toSaleReturnFacts({
    discount: "10.00",
    dueAmount: "0",
    items: [{ id: "a", productName: "Shirt", quantity: 1, total: "100.50" }],
    returns: [{ discountAmount: "0", goodsAmount: "0", items: [], taxAmount: "0" }],
    status: "COMPLETED",
    subtotal: "100.50",
    tax: "0"
  });
  check(
    "a stored sale reads in cents",
    stored.subtotalCents === 10_050 &&
      stored.items[0]?.totalCents === 10_050 &&
      stored.discountCents === 1_000
  );
}

{
  section("the input schema");
  const valid = {
    items: [{ quantity: 1, restock: true, saleItemId: "a" }],
    reason: "DAMAGED",
    refundAmount: "100",
    refundMethod: "CASH",
    returnDate: "2026-12-21"
  };
  check("a whole return parses", createSaleReturnSchema.safeParse(valid).success);
  check(
    "all-zero lines are refused",
    !createSaleReturnSchema.safeParse({ ...valid, items: [{ quantity: 0, saleItemId: "a" }] })
      .success
  );
  check(
    "an unknown reason is refused",
    !createSaleReturnSchema.safeParse({ ...valid, reason: "BORED" }).success
  );
  check(
    "a refund with three decimals is refused",
    !createSaleReturnSchema.safeParse({ ...valid, refundAmount: "1.005" }).success
  );
  check(
    "a date that is not a day is refused",
    !createSaleReturnSchema.safeParse({ ...valid, returnDate: "yesterday" }).success
  );
  check(
    "cash on delivery is not a refund method",
    !createSaleReturnSchema.safeParse({ ...valid, refundMethod: "COD" }).success
  );
}

{
  section("the wiring");
  const service = read("apps/web/src/modules/sales/sale-return.service.ts");
  const createBody = service.slice(
    service.indexOf("export async function createSaleReturn"),
    service.indexOf("export async function cancelSaleReturn")
  );
  const cancelBody = service.slice(
    service.indexOf("export async function cancelSaleReturn"),
    service.indexOf("async function lockSale")
  );

  for (const [name, body] of [
    ["recording", createBody],
    ["cancelling", cancelBody]
  ] as const) {
    const transaction = body.indexOf("prisma.$transaction");
    check(
      `${name} prepares loyalty and the variant DDL before its transaction`,
      body.indexOf("prepareSaleLoyalty(") > -1 &&
        body.indexOf("prepareSaleLoyalty(") < transaction &&
        body.indexOf("ensureProductVariantSchema()") > -1 &&
        body.indexOf("ensureProductVariantSchema()") < transaction
    );
    check(
      `${name} reconciles the sale's points in the same transaction`,
      body.indexOf("reconcileSaleLoyalty(tx") > transaction
    );
  }

  check(
    "recording locks the sale before reading it",
    createBody.indexOf("lockSale(tx") > -1 &&
      createBody.indexOf("lockSale(tx") < createBody.indexOf("tx.sale.findFirst")
  );
  check(
    "recording prices with priceSaleReturn and checks the refund against it",
    createBody.includes("priceSaleReturn(facts, data.items)") &&
      createBody.includes("checkSaleRefund(pricing")
  );
  check(
    "recording refuses a return dated before its sale",
    createBody.includes("saleDayOf(sale.saleDate)")
  );
  check(
    "cancelling locks the sale before re-reading the return",
    cancelBody.indexOf("lockSale(tx") > -1 &&
      cancelBody.indexOf("lockSale(tx") < cancelBody.indexOf("include: {")
  );
  check(
    "cancelling takes restocked units back with a floor in the statement",
    service.includes("gte: line.quantity")
  );

  const saleService = read("apps/web/src/modules/sales/sale.service.ts");
  const update = saleService.slice(
    saleService.indexOf("export async function updateSale"),
    saleService.indexOf("export async function voidSale")
  );
  const voiding = saleService.slice(
    saleService.indexOf("export async function voidSale"),
    saleService.indexOf("export async function recordSalePayment")
  );
  check(
    "an edit is refused while a return stands, under the sale's lock",
    update.indexOf("assertNoLiveReturns(tx, saleId)") > update.indexOf("lockSale(tx")
  );
  check(
    "a void is refused while a return stands, before any stock moves",
    voiding.indexOf("assertNoLiveReturns(tx, saleId)") > -1 &&
      voiding.indexOf("assertNoLiveReturns(tx, saleId)") < voiding.indexOf("restoreProductStock(")
  );
  check(
    "a sale can no longer be saved as returned by hand",
    saleService.includes('data.status === "RETURNED"') &&
      update.includes('existing.status !== "RETURNED"')
  );

  const form = read("apps/web/src/modules/sales/components/sale-form.tsx");
  check(
    "the sale form offers Returned only to a sale already saved that way",
    form.includes('sale?.status === "RETURNED" ? <option value="RETURNED">Returned</option> : null')
  );

  const returnForm = read("apps/web/src/modules/sales/components/sale-return-form.tsx");
  check(
    "the return form previews with the server's own pricing",
    returnForm.includes("priceSaleReturn(facts, request)")
  );

  const actions = read("apps/web/src/modules/sales/sale-return.actions.ts");
  check(
    "both actions resolve the session's store and require the sales entitlement",
    actions.split("await requireStore()").length === 3 &&
      actions.split('requirePlanFeature(store.id, "sales")').length === 3
  );
  check(
    "who recorded a return comes from the session, never the form",
    actions.includes("getCurrentUser()") &&
      !/formData\.get\("(userId|storeId|organizationId)"\)/.test(actions)
  );

  const loyaltySales = read("apps/web/src/modules/loyalty/loyalty.sales.ts");
  check(
    "loyalty reads only live returns and earns on what was kept",
    loyaltySales.includes('status: "COMPLETED"') &&
      loyaltySales.includes("returnedGoodsCents: returnedNetGoodsCents(")
  );

  const schema = read("packages/db/prisma/schema.prisma");
  check(
    "a return number names one return per store",
    /model SaleReturn \{[\s\S]*@@unique\(\[storeId, returnNumber\]\)/.test(schema)
  );

  const page = read("apps/web/src/app/dashboard/sales/returns/page.tsx");
  check("the returns page is no longer a placeholder", !page.includes("coming soon"));
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
