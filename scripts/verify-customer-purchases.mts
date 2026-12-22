/**
 * Customer purchases check.
 *
 * There is no test runner in this repo, so this is the executable check for
 * what counts as a customer's purchase — without a database. The customer list,
 * the Customers report, the AI API's `/customers` and the Store Copilot used to
 * read storefront orders alone, so a customer who only ever bought at the
 * counter showed 0 orders and BDT 0.00 everywhere. Covers:
 *
 * - which orders and which sales count, and that sales are scoped by the store;
 * - spend: orders plus sales, less what live returns credited — a cancelled
 *   return gives nothing back, and a sale can never go below zero;
 * - the last purchase: the later of the two, a sale on its own business day
 *   whichever server saved it;
 * - the breakdown line, and that every reader goes through this one module.
 *
 * Run with: npm run verify:customer-purchases
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  customerOrderWhere,
  customerPurchaseBreakdown,
  customerPurchasesSelect,
  customerSaleWhere,
  saleDayMoment,
  summarizeCustomerPurchases
} from "../apps/web/src/modules/customers/customer-purchases";
import { REPORTED_SALE_STATUSES } from "../apps/web/src/modules/sales/sale-daily-report";

let failures = 0;

function check(label: string, passed: boolean, detail: unknown = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(
    `  FAIL ${label}${detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`
  );
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const day = (iso: string) => new Date(iso);

/* -------------------------------------------------------------------------- */
section("Which rows count");

check(
  "an order counts unless it was cancelled — the rule the list always had",
  JSON.stringify(customerOrderWhere) === JSON.stringify({ status: { not: "CANCELLED" } })
);
check(
  "a sale counts once completed, and only this store's",
  JSON.stringify(customerSaleWhere("store_a")) ===
    JSON.stringify({ status: "COMPLETED", storeId: "store_a" })
);
check(
  "drafts, voids and wholly returned sales are not purchases",
  REPORTED_SALE_STATUSES.filter((status) => status !== "COMPLETED").every(
    (status) => status !== customerSaleWhere("store_a").status
  )
);

const select = customerPurchasesSelect("store_a");
check(
  "the select reads both, each through its own rule",
  JSON.stringify(select.orders.where) === JSON.stringify(customerOrderWhere) &&
    JSON.stringify(select.sales.where) === JSON.stringify(customerSaleWhere("store_a"))
);
check(
  "every return is read with its status, so a cancelled one can be told apart",
  select.sales.select.returns.select.status === true &&
    select.sales.select.returns.select.creditAmount === true
);
check(
  "nothing private rides along: no phone, address, note or cost",
  JSON.stringify(select).match(/phone|address|notes|cost/i) === null
);

/* -------------------------------------------------------------------------- */
section("Spend");

const none = summarizeCustomerPurchases({ orders: [], sales: [] });
check(
  "a customer who bought nothing has nothing",
  none.purchaseCount === 0 && none.spentCents === 0 && none.lastPurchaseAt === null
);

const counterOnly = summarizeCustomerPurchases({
  orders: [],
  sales: [{ returns: [], saleDate: day("2026-10-26T18:00:00.000Z"), total: "3470" }]
});
check(
  "a counter-only customer is a customer who bought: 1 purchase, BDT 3,470",
  counterOnly.purchaseCount === 1 &&
    counterOnly.saleCount === 1 &&
    counterOnly.orderCount === 0 &&
    counterOnly.spentCents === 347000,
  counterOnly
);

const mixed = summarizeCustomerPurchases({
  orders: [
    { createdAt: day("2026-12-01T10:00:00.000Z"), totalAmount: "565" },
    { createdAt: day("2026-11-01T10:00:00.000Z"), totalAmount: "0.10" }
  ],
  sales: [
    {
      returns: [
        { creditAmount: "200", status: "COMPLETED" },
        { creditAmount: "999", status: "CANCELLED" }
      ],
      saleDate: day("2026-12-10T00:00:00.000Z"),
      total: "1000"
    },
    { returns: [], saleDate: day("2026-12-09T18:00:00.000Z"), total: "0.20" }
  ]
});
check(
  "orders and sales add up, less only what live returns credited",
  mixed.spentCents === 56500 + 10 + (100000 - 20000) + 20,
  mixed.spentCents
);
check(
  "counts: two orders, two sales, four purchases",
  mixed.orderCount === 2 && mixed.saleCount === 2 && mixed.purchaseCount === 4
);
check("money is added as cents: 0.10 + 0.20 lands exactly", mixed.spentCents % 100 === 30);

const overCredited = summarizeCustomerPurchases({
  orders: [],
  sales: [
    {
      returns: [
        { creditAmount: "600", status: "COMPLETED" },
        { creditAmount: "600", status: "COMPLETED" }
      ],
      saleDate: day("2026-12-10T00:00:00.000Z"),
      total: "1000"
    }
  ]
});
check("a sale never counts below zero", overCredited.spentCents === 0, overCredited.spentCents);

/* -------------------------------------------------------------------------- */
section("Last purchase");

check(
  "the later of the order and the sale, whichever kind it is",
  mixed.lastPurchaseAt?.toISOString() === "2026-12-10T12:00:00.000Z" &&
    mixed.lastOrderAt?.toISOString() === "2026-12-01T10:00:00.000Z",
  { lastOrderAt: mixed.lastOrderAt, lastPurchaseAt: mixed.lastPurchaseAt }
);
check(
  "rows in any order give the same answer",
  summarizeCustomerPurchases({
    orders: [
      { createdAt: day("2026-11-01T10:00:00.000Z"), totalAmount: "1" },
      { createdAt: day("2026-12-01T10:00:00.000Z"), totalAmount: "1" }
    ],
    sales: []
  }).lastOrderAt?.toISOString() === "2026-12-01T10:00:00.000Z"
);

// The same business day, saved by a server in Dhaka, in UTC and in New York.
const savedAs = [
  "2026-12-19T18:00:00.000Z",
  "2026-12-20T00:00:00.000Z",
  "2026-12-20T05:00:00.000Z"
];
check(
  "a sale is dated by its own day whichever server saved it",
  savedAs.every((iso) => saleDayMoment(day(iso)).toISOString() === "2026-12-20T12:00:00.000Z")
);
check(
  "and that moment reads as that day from UTC−11 to UTC+11",
  ["Pacific/Pago_Pago", "UTC", "Asia/Dhaka", "Pacific/Noumea"].every(
    (timeZone) =>
      new Intl.DateTimeFormat("en-CA", { timeZone }).format(saleDayMoment(day(savedAs[0]!))) ===
      "2026-12-20"
  )
);

/* -------------------------------------------------------------------------- */
section("The breakdown line");

check(
  "both kinds",
  customerPurchaseBreakdown({ orderCount: 1, saleCount: 2 }) === "1 order · 2 sales"
);
check("sales only", customerPurchaseBreakdown({ orderCount: 0, saleCount: 1 }) === "1 sale");
check("orders only", customerPurchaseBreakdown({ orderCount: 3, saleCount: 0 }) === "3 orders");
check("nothing says nothing", customerPurchaseBreakdown({ orderCount: 0, saleCount: 0 }) === "");

/* -------------------------------------------------------------------------- */
section("Wiring");

const customerRepository = read("apps/web/src/modules/customers/customer.repository.ts");
const reportRepository = read("apps/web/src/modules/reports/report.repository.ts");
const customerService = read("apps/web/src/modules/customers/customer.service.ts");
const reportService = read("apps/web/src/modules/reports/report.service.ts");
const aiCustomers = read("apps/web/src/modules/ai/ai-customers.service.ts");
const customersPage = read("apps/web/src/app/dashboard/customers/page.tsx");
const customerTable = read("apps/web/src/modules/customers/components/customer-dashboard.tsx");

check(
  "the customer list and the AI page both select purchases through the shared select",
  customerRepository.includes("...customerPurchasesSelect(storeId)") &&
    customerRepository.includes("...customerPurchasesSelect(query.storeId)") &&
    !customerRepository.includes('orders: {\n        where: { status: { not: "CANCELLED" } }')
);
check(
  "the Customers report selects them the same way",
  reportRepository.includes("...customerPurchasesSelect(storeId)")
);
check(
  "every reader sums through `summarizeCustomerPurchases`, none by hand",
  [customerService, reportService, aiCustomers].every((source) =>
    source.includes("summarizeCustomerPurchases(customer)")
  ) && ![customerService, aiCustomers].some((source) => /orders\.reduce\(/.test(source))
);
check(
  "Recurring and One-time are decided by purchases, not orders",
  (customersPage.match(/customer\.purchaseCount/g) ?? []).length === 4 &&
    !customersPage.includes("orderCount")
);
check(
  "the report's frequency and returning count are purchases too",
  reportService.includes('label: "1 Purchase"') &&
    reportService.includes(
      "returning: customerSummaries.filter((customer) => customer.purchaseCount > 1)"
    )
);
check(
  "a customer with sales is offered their sales, searched by their number",
  customerTable.includes(
    "href={`/dashboard/sales?search=${encodeURIComponent(customer.phone)}`}"
  ) && customerTable.includes("customer.saleCount ?")
);

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
