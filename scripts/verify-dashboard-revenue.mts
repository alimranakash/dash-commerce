/**
 * Dashboard revenue check.
 *
 * There is no test runner in this repo, so this is the executable check for the
 * dashboard's money — without a database. The home page (and, through the
 * same service, the AI API's `/metrics` and the Store Copilot) used to read
 * storefront orders alone, so a shop selling from the Sales page saw BDT 0.00.
 * What is protected here is that it now counts both, and counts each exactly
 * as its own page does:
 *
 * - a sale through the Sales Report's own `completed` filter, nothing wider;
 * - an order as it always was, by the store's business day, never the server's;
 * - the Today and Month cards and the chart agreeing on which day a row is on,
 *   for orders at every minute of a day and sales saved by servers anywhere;
 * - every query scoped by the store (and, for sales, its organization);
 * - money added as integer cents and Top Selling merging both sources.
 *
 * Run with: npm run verify:dashboard-revenue
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildRevenueTrend,
  centsToAmount,
  counterRevenueWhere,
  counterSoldWhere,
  dashboardClock,
  DASHBOARD_TREND_DAYS,
  mergeTopProducts,
  onlineRevenueWhere,
  revenueSplit,
  zonedDayStart
} from "../apps/web/src/modules/analytics/dashboard-revenue";
import {
  dailyReportWhere,
  reportDayInTimeZone,
  saleDateWindow,
  saleDayOf,
  shiftReportDay
} from "../apps/web/src/modules/sales/sale-daily-report";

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
const iso = (date: Date) => date.toISOString();
const scope = { organizationId: "org_a", storeId: "store_a" };

/* -------------------------------------------------------------------------- */
section("The store's clock");

const dhakaEvening = new Date("2026-12-21T19:00:00.000Z"); // 01:00 on the 22nd in Dhaka
const dhaka = dashboardClock("Asia/Dhaka", dhakaEvening);
check(
  "today is the store's day, not the server's: 01:00 in Dhaka is already the 22nd",
  dhaka.today === "2026-12-22" && dhaka.timeZone === "Asia/Dhaka",
  dhaka
);
check("the month starts on its first day", dhaka.monthStart === "2026-12-01", dhaka.monthStart);
check(
  `the chart covers ${DASHBOARD_TREND_DAYS} days, today included`,
  dhaka.trendFrom === shiftReportDay(dhaka.today, -(DASHBOARD_TREND_DAYS - 1)) &&
    dhaka.trendFrom === "2026-12-09",
  dhaka.trendFrom
);
check(
  "a store set to UTC is still on the 21st at that moment",
  dashboardClock("UTC", dhakaEvening).today === "2026-12-21"
);
check(
  "no timezone falls back to the receipt's (the Sales Report's) default",
  dashboardClock(null, dhakaEvening).timeZone === "Asia/Dhaka" &&
    dashboardClock("Not/AZone", dhakaEvening).timeZone === "Asia/Dhaka"
);
check(
  "on the 1st the month is one day long",
  dashboardClock("Asia/Dhaka", new Date("2026-11-30T18:30:00.000Z")).monthStart === "2026-12-01"
);

/* -------------------------------------------------------------------------- */
section("Local midnight");

const midnights: Array<[string, string, string]> = [
  ["2026-12-22", "Asia/Dhaka", "2026-12-21T18:00:00.000Z"],
  ["2026-12-22", "UTC", "2026-12-22T00:00:00.000Z"],
  ["2026-12-22", "Asia/Kolkata", "2026-12-21T18:30:00.000Z"],
  ["2026-03-08", "America/New_York", "2026-03-08T05:00:00.000Z"], // clocks spring forward at 02:00
  ["2026-03-09", "America/New_York", "2026-03-09T04:00:00.000Z"],
  ["2026-11-01", "America/New_York", "2026-11-01T04:00:00.000Z"], // and fall back at 02:00
  ["2026-11-02", "America/New_York", "2026-11-02T05:00:00.000Z"],
  ["2026-12-22", "Pacific/Kiritimati", "2026-12-21T10:00:00.000Z"],
  ["2026-12-22", "Pacific/Pago_Pago", "2026-12-22T11:00:00.000Z"]
];

for (const [day, zone, expected] of midnights) {
  const got = iso(zonedDayStart(day, zone));
  check(`${day} begins at ${expected} in ${zone}`, got === expected, got);
}

/* -------------------------------------------------------------------------- */
section("Which orders count");

const todayRange = { from: "2026-12-22", to: "2026-12-22" };
const orderWhere = onlineRevenueWhere("store_a", todayRange, "Asia/Dhaka");
check(
  "an order counts unless it was cancelled — the rule the dashboard always had",
  JSON.stringify(orderWhere.status) === JSON.stringify({ not: "CANCELLED" })
);
check("orders are scoped by the store", orderWhere.storeId === "store_a");
check(
  "today's orders run from one Dhaka midnight to the next",
  iso(orderWhere.createdAt.gte) === "2026-12-21T18:00:00.000Z" &&
    iso(orderWhere.createdAt.lt) === "2026-12-22T18:00:00.000Z",
  orderWhere.createdAt
);

// The cards filter orders by the window; the chart buckets them by the day
// their instant falls on. Every minute of three days, in four zones, must get
// the same answer from both — otherwise Today and the chart's last bar disagree.
let orderMismatches = 0;

for (const zone of ["Asia/Dhaka", "UTC", "America/New_York", "Asia/Kathmandu"]) {
  for (const day of ["2026-03-08", "2026-11-01", "2026-12-22"]) {
    const window = onlineRevenueWhere("store_a", { from: day, to: day }, zone).createdAt;
    const start = zonedDayStart(day, zone).getTime() - 3 * 60 * 60 * 1000;

    for (let minute = 0; minute < 30 * 60; minute += 7) {
      const instant = new Date(start + minute * 60 * 1000);
      const inWindow = instant >= window.gte && instant < window.lt;
      const onDay = reportDayInTimeZone(instant, zone) === day;

      if (inWindow !== onDay) {
        orderMismatches += 1;
      }
    }
  }
}

check(
  "the cards' window and the chart's day agree for every order minute tried",
  orderMismatches === 0,
  orderMismatches
);

const monthWhere = onlineRevenueWhere(
  "store_a",
  { from: "2026-12-01", to: "2026-12-22" },
  "Asia/Dhaka"
);
check(
  "this month's orders run from the 1st's local midnight to the end of today",
  iso(monthWhere.createdAt.gte) === "2026-11-30T18:00:00.000Z" &&
    iso(monthWhere.createdAt.lt) === "2026-12-22T18:00:00.000Z"
);

/* -------------------------------------------------------------------------- */
section("Which sales count");

const saleWhere = counterRevenueWhere(scope, todayRange);
check(
  "a sale counts exactly as the Sales Report counts it",
  JSON.stringify(saleWhere) === JSON.stringify(dailyReportWhere(scope, todayRange).completed),
  saleWhere
);
check("only completed sales — not drafts, returns or voids", saleWhere.status === "COMPLETED");
check(
  "sales are scoped by the store and its organization",
  saleWhere.storeId === "store_a" && saleWhere.organizationId === "org_a"
);

const sold = counterSoldWhere(scope);
check(
  "Top Selling reads every completed sale of this store, undated",
  JSON.stringify(sold) ===
    JSON.stringify({ organizationId: "org_a", status: "COMPLETED", storeId: "store_a" })
);

// A sale stores a day as midnight wherever the saving server ran. The cards
// filter by the report's window, the chart buckets by `saleDayOf`: both must
// put it on the same day for every offset a server can have.
let saleMismatches = 0;

for (let offsetHours = -11; offsetHours <= 12; offsetHours += 0.5) {
  for (const day of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    const stored = new Date(Date.parse(`${day}T00:00:00.000Z`) - offsetHours * 60 * 60 * 1000);
    const window = saleDateWindow("2026-12-21");
    const inWindow = stored >= window.gte && stored < window.lt;

    if (inWindow !== (saleDayOf(stored) === "2026-12-21") || saleDayOf(stored) !== day) {
      saleMismatches += 1;
    }
  }
}

check(
  "a sale saved at any server offset lands on its own day, in the cards and the chart",
  saleMismatches === 0,
  saleMismatches
);

/* -------------------------------------------------------------------------- */
section("Money");

check("nothing is 0.00", centsToAmount(revenueSplit(null, undefined).totalCents) === "0.00");
check(
  "orders and sales add as cents: 0.10 + 0.20 is 0.30",
  JSON.stringify(revenueSplit("0.10", "0.20")) ===
    JSON.stringify({ onlineCents: 10, salesCents: 20, totalCents: 30 }) &&
    centsToAmount(30) === "0.30"
);
check(
  "a Decimal's own string survives the trip",
  centsToAmount(revenueSplit({ toString: () => "565" }, { toString: () => "800.5" }).totalCents) ===
    "1365.50"
);
check("amounts keep two places", centsToAmount(80000) === "800.00" && centsToAmount(5) === "0.05");
check("a negative amount keeps its sign", centsToAmount(-1234) === "-12.34");

/* -------------------------------------------------------------------------- */
section("The chart");

const trend = buildRevenueTrend({
  orders: [
    { createdAt: new Date("2026-12-21T18:30:00.000Z"), totalAmount: "100" }, // 00:30 on the 22nd in Dhaka
    { createdAt: new Date("2026-12-21T17:59:00.000Z"), totalAmount: "50.25" }, // 23:59 on the 21st
    { createdAt: new Date("2026-12-01T00:00:00.000Z"), totalAmount: "999" } // before the chart
  ],
  range: { from: dhaka.trendFrom, to: dhaka.today },
  sales: [
    { saleDate: new Date("2026-12-20T00:00:00.000Z"), total: "500" }, // saved by a UTC server
    { saleDate: new Date("2026-12-19T18:00:00.000Z"), total: "300" }, // saved by a Dhaka server
    { saleDate: new Date("2026-12-23T00:00:00.000Z"), total: "70" } // after today
  ],
  timeZone: "Asia/Dhaka"
});
const byDay = new Map(trend.map((row) => [row.day, row]));

check(
  `one row for each of the ${DASHBOARD_TREND_DAYS} days, empty ones included, oldest first`,
  trend.length === DASHBOARD_TREND_DAYS &&
    trend[0]?.day === "2026-12-09" &&
    trend.at(-1)?.day === "2026-12-22" &&
    trend.every((row, index) => index === 0 || row.day > (trend[index - 1]?.day ?? "")),
  trend.map((row) => row.day)
);
check(
  "an order is on the store's day: 00:30 Dhaka is the 22nd, 23:59 is the 21st",
  byDay.get("2026-12-22")?.onlineCents === 10000 && byDay.get("2026-12-21")?.onlineCents === 5025
);
check(
  "sales saved by a UTC server and a Dhaka server for the 20th are both the 20th",
  byDay.get("2026-12-20")?.salesCents === 80000
);
check(
  "rows outside the chart are left out rather than piled onto an edge",
  trend.reduce((sum, row) => sum + row.totalCents, 0) === 10000 + 5025 + 80000
);
check(
  "each day's total is its orders plus its sales",
  trend.every((row) => row.totalCents === row.onlineCents + row.salesCents)
);
check("a quiet day is a zero, not a gap", byDay.get("2026-12-15")?.totalCents === 0);

/* -------------------------------------------------------------------------- */
section("Top Selling");

const merged = mergeTopProducts(
  [
    { productId: "a", quantity: 5, revenue: "500" },
    { productId: "b", quantity: 4, revenue: "400" },
    { productId: "c", quantity: 3, revenue: "300" },
    { productId: "z", quantity: 0, revenue: null }
  ],
  [
    { productId: "c", quantity: 3, revenue: "330.50" },
    { productId: "d", quantity: 4, revenue: "800" },
    { productId: "e", quantity: 1, revenue: "10" }
  ],
  3
);

check(
  "a product sold both ways adds up — third in each list, first in the sum",
  merged[0]?.productId === "c" && merged[0].quantitySold === 6 && merged[0].revenueCents === 63050,
  merged
);
check(
  "a tie on units goes to the product that brought in more",
  merged[1]?.productId === "a" && merged[2]?.productId === "d",
  merged.map((row) => row.productId)
);
check("the list stops at the number asked for", merged.length === 3);
check(
  "a sales-only product is listed like any other",
  mergeTopProducts([], [{ productId: "d", quantity: 2, revenue: "20" }], 5)[0]?.productId === "d"
);
check(
  "a product with nothing sold is not listed",
  !mergeTopProducts([{ productId: "z", quantity: 0, revenue: null }], [], 5).length
);
check(
  "a full tie is broken by id, so the list never reshuffles",
  JSON.stringify(
    mergeTopProducts(
      [
        { productId: "y", quantity: 1, revenue: "1" },
        { productId: "x", quantity: 1, revenue: "1" }
      ],
      [],
      5
    ).map((row) => row.productId)
  ) === JSON.stringify(["x", "y"])
);

/* -------------------------------------------------------------------------- */
section("Wiring");

const repository = read("apps/web/src/modules/analytics/analytics.repository.ts");
const service = read("apps/web/src/modules/analytics/analytics.service.ts");
const page = read("apps/web/src/app/dashboard/page.tsx");
const aiService = read("apps/web/src/modules/ai/ai-analytics.service.ts");

check(
  "the repository keeps no clock of its own (no server-local midnight)",
  !/setHours|new Date\(/.test(repository)
);
check(
  "every sale read goes through the shared filters",
  // The cards share one read (`getTakingsRecord`); the chart has its own.
  (repository.match(/prisma\.sale\.(aggregate|groupBy)\(/g) ?? []).length === 2 &&
    (repository.match(/where: counterRevenueWhere\(scope, /g) ?? []).length === 2 &&
    repository.includes("sale: counterSoldWhere(scope)")
);
check(
  "every revenue order read goes through the shared filter",
  (repository.match(/prisma\.order\.(aggregate|findMany)\(/g) ?? []).length === 3 &&
    (repository.match(/where: onlineRevenueWhere\(/g) ?? []).length === 2 &&
    /getRecentOrdersRecord[\s\S]*?prisma\.order\.findMany/.test(repository)
);
check(
  "the clock comes from the store's own timezone",
  service.includes("dashboardClock(store.timezone, now)") && repository.includes("timezone: true")
);
check(
  "the cards' strings are the split's totals, so the AI API reads what the dashboard shows",
  service.includes("thisMonthRevenue: centsToAmount(thisMonth.totalCents)") &&
    service.includes("todayRevenue: centsToAmount(today.totalCents)") &&
    aiService.includes("getDashboardMetrics(storeId)")
);
check(
  "the page shows both sources under each revenue card and draws the chart from the trend",
  (page.match(/helper=\{<RevenueSources /g) ?? []).length === 2 &&
    page.includes("<RecentSales currency={currency} trend={revenueTrend} />")
);

const productsPage = read("apps/web/src/app/dashboard/products/page.tsx");
const productRow = read("apps/web/src/modules/products/components/product-row.tsx");

check(
  "with no limit the merge keeps every product sold, as the Products page needs",
  mergeTopProducts(
    Array.from({ length: 40 }, (_, index) => ({ productId: `p${index}`, quantity: 1, revenue: 1 })),
    [],
    Number.POSITIVE_INFINITY
  ).length === 40
);
check(
  "the Products page's Total Sales is Top Selling's own merge, and the row draws it",
  service.includes("mergeTopProducts(groups.online, groups.sales, Number.POSITIVE_INFINITY)") &&
    productsPage.includes("salesTotals.get(product.id)?.quantitySold") &&
    productRow.includes("<ProductSales currency={currency} product={product} />")
);

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
