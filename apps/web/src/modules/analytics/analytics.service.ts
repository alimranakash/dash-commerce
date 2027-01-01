import {
  getDashboardMetricsRecord,
  getDashboardStoreRecord,
  getLowStockProductsRecord,
  getProductSalesRecords,
  getProductTitlesRecord,
  getRecentOrdersRecord,
  getRevenueTrendRecords,
  getTakingsRecord
} from "./analytics.repository";
import type {
  DashboardLowStockProduct,
  DashboardMetrics,
  DashboardRecentOrder,
  DashboardRevenueTrend,
  DashboardTopProduct,
  ProductSalesTotal,
  SalesSummary
} from "./analytics.types";
import {
  buildRevenueTrend,
  centsToAmount,
  dashboardClock,
  mergeTopProducts,
  revenueSplit,
  type DashboardDayRange,
  type DashboardScope
} from "./dashboard-revenue";

/*
 * The seller's home page, and — through `modules/ai/ai-analytics.service.ts` —
 * the AI API's `/metrics` and the Store Copilot. Revenue and Top Selling count
 * both orders and completed sales; see `dashboard-revenue.ts` for exactly which.
 */

const TOP_PRODUCTS = 5;

async function resolveDashboardStore(storeId: string, now: Date) {
  const store = await getDashboardStoreRecord(storeId);

  return store
    ? {
        clock: dashboardClock(store.timezone, now),
        scope: { organizationId: store.organizationId, storeId: store.id }
      }
    : null;
}

export async function getDashboardMetrics(
  storeId: string,
  now: Date = new Date()
): Promise<DashboardMetrics> {
  const store = await resolveDashboardStore(storeId, now);

  if (!store) {
    return emptyMetrics();
  }

  const record = await getDashboardMetricsRecord(store.scope, store.clock);
  const today = revenueSplit(record.revenue.today.online, record.revenue.today.sales);
  const thisMonth = revenueSplit(record.revenue.thisMonth.online, record.revenue.thisMonth.sales);

  return {
    counts: {
      thisMonth: {
        orders: record.revenue.thisMonth.orderCount,
        sales: record.revenue.thisMonth.saleCount
      },
      today: { orders: record.revenue.today.orderCount, sales: record.revenue.today.saleCount }
    },
    lowStockProducts: record.lowStockProducts,
    pendingOrders: record.pendingOrders,
    revenue: { thisMonth, today },
    thisMonthRevenue: centsToAmount(thisMonth.totalCents),
    todayRevenue: centsToAmount(today.totalCents),
    totalOrders: record.totalOrders,
    totalProducts: record.totalProducts
  };
}

/**
 * The home page's revenue for any span of business days, so "yesterday" or
 * "last month" is counted exactly as its Today and This month cards are. With
 * no range it is today. Days named the wrong way round are swapped.
 */
export async function getSalesSummary(
  storeId: string,
  range: Partial<DashboardDayRange> = {},
  now: Date = new Date()
): Promise<SalesSummary> {
  const store = await resolveDashboardStore(storeId, now);
  const { today } = store?.clock ?? dashboardClock(null, now);
  const start = range.from ?? range.to ?? today;
  const end = range.to ?? (range.from && range.from > today ? range.from : today);
  const days = start <= end ? { from: start, to: end } : { from: end, to: start };

  if (!store) {
    return { counts: { orders: 0, sales: 0 }, ...days, revenue: revenueSplit(null, null) };
  }

  const record = await getTakingsRecord(store.scope, days, store.clock.timeZone);

  return {
    counts: { orders: record.orderCount, sales: record.saleCount },
    ...days,
    revenue: revenueSplit(record.online, record.sales)
  };
}

export async function getRevenueTrend(
  storeId: string,
  now: Date = new Date()
): Promise<DashboardRevenueTrend> {
  const store = await resolveDashboardStore(storeId, now);
  const clock = store?.clock ?? dashboardClock(null, now);
  const records = store
    ? await getRevenueTrendRecords(store.scope, store.clock)
    : { orders: [], range: { from: clock.trendFrom, to: clock.today }, sales: [] };

  return {
    days: buildRevenueTrend({ ...records, timeZone: clock.timeZone }),
    timeZone: clock.timeZone
  };
}

export async function getRecentOrders(storeId: string): Promise<DashboardRecentOrder[]> {
  const orders = await getRecentOrdersRecord(storeId);

  return orders.map((order) => ({
    ...order,
    totalAmount: order.totalAmount.toString()
  }));
}

export async function getTopProducts(storeId: string): Promise<DashboardTopProduct[]> {
  const store = await resolveDashboardStore(storeId, new Date());

  if (!store) {
    return [];
  }

  const groups = await getProductSalesRecords(store.scope);
  const top = mergeTopProducts(groups.online, groups.sales, TOP_PRODUCTS);
  const products = await getProductTitlesRecord(
    storeId,
    top.map((product) => product.productId)
  );
  const titles = new Map(products.map((product) => [product.id, product.title]));

  return top.map((product) => ({
    productId: product.productId,
    quantitySold: product.quantitySold,
    revenue: centsToAmount(product.revenueCents),
    title: titles.get(product.productId) ?? "Deleted product"
  }));
}

/**
 * Units sold and what they brought in, for every product that has sold at all:
 * the Products page's Total Sales column. Top Selling's own merge without its
 * limit, so the two can never quote different figures for one product.
 */
export async function getProductSalesTotals(
  scope: DashboardScope
): Promise<Map<string, ProductSalesTotal>> {
  const groups = await getProductSalesRecords(scope);

  return new Map(
    mergeTopProducts(groups.online, groups.sales, Number.POSITIVE_INFINITY).map((product) => [
      product.productId,
      { quantitySold: product.quantitySold, revenue: centsToAmount(product.revenueCents) }
    ])
  );
}

export async function getLowStockProducts(storeId: string): Promise<DashboardLowStockProduct[]> {
  return getLowStockProductsRecord(storeId);
}

function emptyMetrics(): DashboardMetrics {
  const none = revenueSplit(null, null);

  return {
    counts: { thisMonth: { orders: 0, sales: 0 }, today: { orders: 0, sales: 0 } },
    lowStockProducts: 0,
    pendingOrders: 0,
    revenue: { thisMonth: none, today: none },
    thisMonthRevenue: centsToAmount(0),
    todayRevenue: centsToAmount(0),
    totalOrders: 0,
    totalProducts: 0
  };
}
