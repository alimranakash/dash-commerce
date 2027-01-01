import type { DashboardTrendDay, RevenueSplit } from "./dashboard-revenue";

/** How many orders (any but cancelled) and completed sales a period's revenue came from. */
export type TakingsCount = { orders: number; sales: number };

/** One span of business days, orders and completed sales together. */
export type SalesSummary = {
  counts: TakingsCount;
  from: string;
  revenue: RevenueSplit;
  to: string;
};

export type DashboardMetrics = {
  counts: { thisMonth: TakingsCount; today: TakingsCount };
  lowStockProducts: number;
  pendingOrders: number;
  /** Orders and completed sales together — what `thisMonthRevenue` and `todayRevenue` add up. */
  revenue: { thisMonth: RevenueSplit; today: RevenueSplit };
  thisMonthRevenue: string;
  todayRevenue: string;
  totalOrders: number;
  totalProducts: number;
};

export type DashboardRecentOrder = {
  createdAt: Date;
  currency: string;
  customerName: string;
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: string;
};

export type DashboardRevenueTrend = {
  days: DashboardTrendDay[];
  timeZone: string;
};

export type DashboardTopProduct = {
  productId: string;
  revenue: string;
  title: string;
  quantitySold: number;
};

export type ProductSalesTotal = Pick<DashboardTopProduct, "quantitySold" | "revenue">;

export type DashboardLowStockProduct = {
  id: string;
  lowStockThreshold: number;
  stockQuantity: number;
  title: string;
};
