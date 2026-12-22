import {
  dailyReportClock,
  dailyReportWhere,
  moneyCents,
  reportDayInTimeZone,
  saleDayOf,
  shiftReportDay,
  type DailyReportScope,
  type ReportMoney
} from "../sales/sale-daily-report";

/*
 * The dashboard's money, from both places a shop takes it: storefront orders
 * (the Orders page) and the sales staff record by hand (the Sales page). Until
 * this existed the dashboard read orders alone, so a shop that sells at a
 * counter saw BDT 0.00 beside a Sales Report full of takings.
 *
 * Nothing here is a new definition. An order counts as it always has — any
 * status but cancelled — and a sale counts exactly as the Sales Report counts
 * it: completed, on its sale day, through the report's own `dailyReportWhere`.
 * So the dashboard's "today" can never disagree with the report's "today", and
 * the AI API, which reads the same service, cannot disagree with either.
 *
 * One clock for both. "Today" is the store's business day in its own timezone
 * (`dailyReportClock`, which is what the report and the receipt use): an order
 * is placed at an instant, so it is bucketed by that day's local midnights; a
 * sale stores a day, so it is matched by the report's window around it. The
 * arithmetic is pure so `npm run verify:dashboard-revenue` can drive it without
 * a database.
 */

/** How many business days the dashboard's sales chart covers, today included. */
export const DASHBOARD_TREND_DAYS = 14;

/** The store the request resolved: every query here is scoped by it. */
export type DashboardScope = DailyReportScope;

export type DashboardClock = {
  /** The first day of this calendar month. */
  monthStart: string;
  timeZone: string;
  /** Today in the store's timezone, `YYYY-MM-DD`. */
  today: string;
  /** The chart's first day. */
  trendFrom: string;
};

export type DashboardDayRange = { from: string; to: string };

export function dashboardClock(
  storeTimeZone: string | null | undefined,
  now: Date = new Date()
): DashboardClock {
  const { timeZone, today } = dailyReportClock(storeTimeZone, now);

  return {
    monthStart: `${today.slice(0, 7)}-01`,
    timeZone,
    today,
    trendFrom: shiftReportDay(today, -(DASHBOARD_TREND_DAYS - 1))
  };
}

/* -------------------------------------------------------------------------- */
/* Which rows count                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The instant a business day begins in a timezone — its local midnight — so
 * an order's `createdAt` can be compared with it. Two passes, because the
 * offset at a first guess can differ from the offset at midnight on a day the
 * clocks change.
 */
export function zonedDayStart(day: string, timeZone: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const wall = Date.UTC(year ?? 1970, (month ?? 1) - 1, date ?? 1);
  const guess = wall - timeZoneOffsetMs(wall, timeZone);

  return new Date(wall - timeZoneOffsetMs(guess, timeZone));
}

/** Orders that are revenue: every one but a cancelled one, placed within these business days. */
export function onlineRevenueWhere(storeId: string, range: DashboardDayRange, timeZone: string) {
  return {
    createdAt: {
      gte: zonedDayStart(range.from, timeZone),
      lt: zonedDayStart(shiftReportDay(range.to, 1), timeZone)
    },
    status: { not: "CANCELLED" as const },
    storeId
  };
}

/** Sales that are revenue over these days: the Sales Report's own "completed" filter. */
export function counterRevenueWhere(scope: DashboardScope, range: DashboardDayRange) {
  return dailyReportWhere(scope, range).completed;
}

/** Every completed sale the store has ever made — what Top Selling reads, as it reads every order. */
export function counterSoldWhere(scope: DashboardScope) {
  return {
    organizationId: scope.organizationId,
    status: "COMPLETED" as const,
    storeId: scope.storeId
  };
}

/* -------------------------------------------------------------------------- */
/* The figures                                                                */
/* -------------------------------------------------------------------------- */

export type RevenueSplit = { onlineCents: number; salesCents: number; totalCents: number };

export function revenueSplit(online: ReportMoney, sales: ReportMoney): RevenueSplit {
  const onlineCents = moneyCents(online);
  const salesCents = moneyCents(sales);

  return { onlineCents, salesCents, totalCents: onlineCents + salesCents };
}

/** Whole cents as the plain decimal string the dashboard and the AI API carry money in. */
export function centsToAmount(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const whole = Math.abs(Math.trunc(cents));

  return `${sign}${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, "0")}`;
}

export type DashboardTrendDay = {
  /** `YYYY-MM-DD`, a business day in the store's timezone. */
  day: string;
  onlineCents: number;
  salesCents: number;
  totalCents: number;
};

/**
 * One row per business day of the range, empty days included — a chart that
 * skipped them would draw a quiet week as a busy one. Orders are placed on the
 * day their instant falls on in the store's timezone; sales on the day they
 * store. Anything outside the range is ignored rather than piled onto an edge.
 */
export function buildRevenueTrend(input: {
  orders: Array<{ createdAt: Date; totalAmount: ReportMoney }>;
  range: DashboardDayRange;
  sales: Array<{ saleDate: Date; total: ReportMoney }>;
  timeZone: string;
}): DashboardTrendDay[] {
  const days = new Map<string, DashboardTrendDay>();

  for (let day = input.range.from; day <= input.range.to; day = shiftReportDay(day, 1)) {
    days.set(day, { day, onlineCents: 0, salesCents: 0, totalCents: 0 });
  }

  for (const order of input.orders) {
    const row = days.get(reportDayInTimeZone(order.createdAt, input.timeZone));

    if (row) {
      const cents = moneyCents(order.totalAmount);
      row.onlineCents += cents;
      row.totalCents += cents;
    }
  }

  for (const sale of input.sales) {
    const row = days.get(saleDayOf(sale.saleDate));

    if (row) {
      const cents = moneyCents(sale.total);
      row.salesCents += cents;
      row.totalCents += cents;
    }
  }

  return [...days.values()];
}

export type ProductSalesGroup = { productId: string; quantity: number; revenue: ReportMoney };

export type MergedTopProduct = {
  productId: string;
  quantitySold: number;
  revenueCents: number;
};

/**
 * Units sold per product across orders and sales, best first. Ties go to the
 * product that brought in more, then to the id, so the list never reshuffles
 * between two loads of the same data.
 */
export function mergeTopProducts(
  online: ProductSalesGroup[],
  sales: ProductSalesGroup[],
  take: number
): MergedTopProduct[] {
  const products = new Map<string, MergedTopProduct>();

  for (const group of [...online, ...sales]) {
    const row = products.get(group.productId) ?? {
      productId: group.productId,
      quantitySold: 0,
      revenueCents: 0
    };

    row.quantitySold += group.quantity;
    row.revenueCents += moneyCents(group.revenue);
    products.set(group.productId, row);
  }

  return [...products.values()]
    .filter((row) => row.quantitySold > 0)
    .sort(
      (a, b) =>
        b.quantitySold - a.quantitySold ||
        b.revenueCents - a.revenueCents ||
        (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)
    )
    .slice(0, take);
}

/* -------------------------------------------------------------------------- */

/** Local wall-clock time minus UTC at an instant, in milliseconds. */
function timeZoneOffsetMs(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric"
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const local = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour") % 24,
    part("minute"),
    part("second")
  );

  return local - Math.floor(instant / 1000) * 1000;
}
