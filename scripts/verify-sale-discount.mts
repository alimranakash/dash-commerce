/**
 * Sale discount check.
 *
 * There is no test runner in this repo, so this is the executable check for the
 * counter's sale-level discount at /dashboard/sales/new, typed either as money
 * or as a percentage of the subtotal — without a database.
 *
 * Covers:
 * - an amount comes off as typed and is capped at the subtotal, as it always was;
 * - a percentage is worked out in whole cents and basis points, rounded half up,
 *   so 12.5% of 333.33 is 41.67 and never a float's 41.66;
 * - the schema refuses more than 100%, keeps an amount over 100 legal, refuses
 *   an unknown type and reads a missing one as an amount;
 * - the service and the form both call the one rule, and only the amount it
 *   came to is stored — there is no discount-type column to drift;
 * - the extra discount is money on top, capped at what the discount left, and
 *   stored inside `discount` with it; `extraDiscount` only records the split,
 *   which the receipt prints and an edit reopens.
 *
 * Run with: npm run verify:sale-discount
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { saleDiscountCents, saleExtraDiscountCents } from "../apps/web/src/modules/sales/sale-discount";
import { buildSaleReceipt, type ReceiptSaleRecord } from "../apps/web/src/modules/sales/sale-receipt";
import { formatSaleMoney } from "../apps/web/src/modules/sales/sale-scan";
import { createSaleSchema } from "../apps/web/src/modules/sales/sale.schema";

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

function equals(label: string, actual: number, expected: number) {
  check(label, actual === expected, `got ${actual}, expected ${expected}`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

const baseSale = {
  items: [{ productId: "p1", quantity: 1, unitPrice: "1200.00" }],
  saleDate: "2026-10-27"
};

{
  section("an amount");
  equals("50 taka off 1,200 is 50 taka", saleDiscountCents(120_000, "50", "AMOUNT"), 5_000);
  equals("cents survive: 12.34 is 1,234 cents", saleDiscountCents(120_000, "12.34", "AMOUNT"), 1_234);
  equals("more than the subtotal is capped at it", saleDiscountCents(10_000, "250", "AMOUNT"), 10_000);
  equals("an empty box takes nothing off", saleDiscountCents(120_000, "", "AMOUNT"), 0);
  equals("a negative takes nothing off", saleDiscountCents(120_000, "-20", "AMOUNT"), 0);
  equals("a word takes nothing off", saleDiscountCents(120_000, "ten", "AMOUNT"), 0);
}

{
  section("a percentage");
  equals("10% of 1,200 is 120", saleDiscountCents(120_000, "10", "PERCENT"), 12_000);
  equals("12.5% of 333.33 rounds half up to 41.67", saleDiscountCents(33_333, "12.5", "PERCENT"), 4_167);
  equals("33.33% of 99.99 is 33.33", saleDiscountCents(9_999, "33.33", "PERCENT"), 3_333);
  equals("100% is the whole subtotal", saleDiscountCents(120_000, "100", "PERCENT"), 120_000);
  equals("more than 100% never takes more than the subtotal", saleDiscountCents(120_000, "150", "PERCENT"), 120_000);
  equals("0% takes nothing off", saleDiscountCents(120_000, "0", "PERCENT"), 0);
  equals("an empty box takes nothing off", saleDiscountCents(120_000, "", "PERCENT"), 0);
  equals("a percentage of an empty cart is nothing", saleDiscountCents(0, "10", "PERCENT"), 0);
  equals("0.01% of 1 taka rounds to nothing, not to a cent", saleDiscountCents(100, "0.01", "PERCENT"), 0);
}

{
  section("the schema");
  const percent = createSaleSchema.safeParse({ ...baseSale, discount: "10", discountType: "PERCENT" });
  check("10% parses", percent.success);

  const full = createSaleSchema.safeParse({ ...baseSale, discount: "100", discountType: "PERCENT" });
  check("100% parses", full.success);

  const over = createSaleSchema.safeParse({ ...baseSale, discount: "100.01", discountType: "PERCENT" });
  check(
    "100.01% is refused, on the discount field",
    !over.success && over.error.issues.some((issue) => issue.path[0] === "discount")
  );

  const amount = createSaleSchema.safeParse({ ...baseSale, discount: "500", discountType: "AMOUNT" });
  check("an amount over 100 is still an amount, and legal", amount.success);

  const missing = createSaleSchema.safeParse({ ...baseSale, discount: "50" });
  check(
    "no type reads as an amount — what every form before the switch meant",
    missing.success && missing.data.discountType === "AMOUNT"
  );

  const unknown = createSaleSchema.safeParse({ ...baseSale, discount: "10", discountType: "RATIO" });
  check("an unknown type is refused", !unknown.success);

  const precise = createSaleSchema.safeParse({ ...baseSale, discount: "12.345", discountType: "PERCENT" });
  check("a percentage with three decimals is refused, as money is", !precise.success);
}

{
  section("one rule, one stored figure");
  const service = read("apps/web/src/modules/sales/sale.service.ts");
  check(
    "the service applies the rule to its own subtotal",
    service.includes("saleDiscountCents(subtotalCents, discount, discountType)")
  );
  check(
    "create and update both pass the type through",
    service.split("calculateTotals(items, data.discount, data.discountType,").length === 3
  );

  const form = read("apps/web/src/modules/sales/components/sale-form.tsx");
  check("the form's live total uses the same rule", form.includes("saleDiscountCents(Math.round(subtotal * 100), discount, discountType)"));
  check("the form posts the type beside the value", form.includes('name="discountType" type="hidden" value={discountType}'));

  const schema = read("packages/db/prisma/schema.prisma");
  const saleModel = schema.slice(schema.indexOf("model Sale {"), schema.indexOf("}", schema.indexOf("model Sale {")));
  check("Sale stores the amount alone — no discount type to drift from it", saleModel.includes("discount") && !/discountType/.test(saleModel));
}

{
  section("the extra discount");
  equals("50 taka on top of 120 off 1,200 is 50", saleExtraDiscountCents(120_000, 12_000, "50"), 5_000);
  equals("it is capped at what the discount left", saleExtraDiscountCents(120_000, 100_000, "500"), 20_000);
  equals("after a 100% discount there is nothing left to take", saleExtraDiscountCents(120_000, 120_000, "50"), 0);
  equals("with no discount it is capped at the subtotal", saleExtraDiscountCents(10_000, 0, "250"), 10_000);
  equals("an empty box takes nothing off", saleExtraDiscountCents(120_000, 0, ""), 0);
  equals("a negative takes nothing off", saleExtraDiscountCents(120_000, 0, "-20"), 0);
  equals("cents survive", saleExtraDiscountCents(120_000, 0, "0.05"), 5);

  const extra = createSaleSchema.safeParse({ ...baseSale, discount: "10", discountType: "PERCENT", extraDiscount: "50" });
  check("a percentage with money on top parses", extra.success && extra.data.extraDiscount === "50");
  const none = createSaleSchema.safeParse({ ...baseSale });
  check("a form that posts none (older than the field) means no extra discount", none.success && none.data.extraDiscount === "0");
  check("a negative extra discount is refused", !createSaleSchema.safeParse({ ...baseSale, extraDiscount: "-5" }).success);
  check("three decimals are refused, as money is", !createSaleSchema.safeParse({ ...baseSale, extraDiscount: "1.005" }).success);

  const service = read("apps/web/src/modules/sales/sale.service.ts");
  check(
    "create and update both pass it through",
    service.split("calculateTotals(items, data.discount, data.discountType, data.extraDiscount,").length === 3
  );
  check(
    "the service caps it after its own discount and stores both as one discount",
    service.includes("saleExtraDiscountCents(subtotalCents, discountCents, extraDiscount)") &&
      service.includes("discount: centsToMoney(discountCents + extraCents)") &&
      service.includes("extraDiscount: centsToMoney(extraCents)") &&
      service.includes("subtotalCents - discountCents - extraCents + taxCents + shippingCents")
  );
  check(
    "create and update both record the split",
    service.split("extraDiscount: totals.extraDiscount,").length === 3
  );

  const form = read("apps/web/src/modules/sales/components/sale-form.tsx");
  check(
    "the form's live total caps it the same way, after the same discount",
    form.includes("saleExtraDiscountCents(Math.round(subtotal * 100), discountCents, extraDiscount)") &&
      form.includes("subtotal - discountAmount - extraAmount +")
  );
  check("the form posts it", form.includes('name="extraDiscount"'));
  check("the action reads it", read("apps/web/src/modules/sales/sale.actions.ts").includes('extraDiscount: stringValue(formData.get("extraDiscount")) || "0"'));

  const edit = read("apps/web/src/app/dashboard/sales/[saleId]/edit/page.tsx");
  check(
    "an edit reopens each field holding its own part",
    edit.includes("discount: sale.discount.minus(sale.extraDiscount).toFixed(2)") &&
      edit.includes("extraDiscount: sale.extraDiscount.toFixed(2)")
  );

  const schema = read("packages/db/prisma/schema.prisma");
  const saleModel = schema.slice(schema.indexOf("model Sale {"), schema.indexOf("}", schema.indexOf("model Sale {")));
  check(
    "the column is additive: it defaults to 0, so existing sales and `db push` need nothing",
    /extraDiscount\s+Decimal\s+@default\(0\)/.test(saleModel)
  );

  const money = (value: string) => ({ toString: () => value });
  const record: ReceiptSaleRecord = {
    completedAt: null,
    createdAt: new Date("2026-10-27T09:40:00Z"),
    customer: null,
    discount: money("170.00"),
    dueAmount: money("0.00"),
    extraDiscount: money("50.00"),
    items: [{ discount: money("0.00"), id: "i1", productName: "Cap", quantity: 1, total: money("1200.00"), unitPrice: money("1200.00") }],
    paidAmount: money("1030.00"),
    paymentMethod: "CASH",
    paymentStatus: "PAID",
    saleDate: new Date(2026, 9, 27),
    saleNumber: "SALE-000001",
    saleType: "OFFLINE",
    shipping: money("0.00"),
    status: "COMPLETED",
    subtotal: money("1200.00"),
    tax: money("0.00"),
    total: money("1030.00")
  };
  const store = { currency: "BDT", name: "Shop", timezone: "Asia/Dhaka" };
  const bdt = (value: number) => formatSaleMoney(value, "BDT");
  const split = buildSaleReceipt(record, store, {}).totals;
  check(
    "the receipt prints the discount and the extra discount on their own lines",
    split.discount === bdt(120) && split.extraDiscount === bdt(50) && split.total === bdt(1030),
    JSON.stringify(split)
  );
  const older = buildSaleReceipt({ ...record, extraDiscount: undefined }, store, {}).totals;
  check("a sale with no extra discount prints its whole discount as one line", older.discount === bdt(170) && older.extraDiscount === null);
  const onlyExtra = buildSaleReceipt({ ...record, discount: money("50.00") }, store, {}).totals;
  check("an extra discount alone prints no empty Discount line", onlyExtra.discount === null && onlyExtra.extraDiscount === bdt(50));
  check("the receipt renders the line", read("apps/web/src/modules/sales/components/sale-receipt.tsx").includes('label="Extra discount"'));
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
