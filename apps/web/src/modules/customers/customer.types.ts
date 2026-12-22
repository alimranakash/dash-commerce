export type CustomerRow = {
  /** Their most recent address in this store, as one line, or null when none was ever given. */
  address: string | null;
  createdAt: Date;
  currency: string;
  email: string | null;
  id: string;
  /** The latest order or completed sale. */
  lastPurchaseAt: Date | null;
  /** The customer's loyalty membership in this store, or null when they never joined. */
  loyalty: { points: number; suspended: boolean } | null;
  name: string;
  /** Storefront orders, cancelled ones excluded. */
  orderCount: number;
  phone: string;
  /** Orders and completed sales together: what Recurring and One-time are decided by. */
  purchaseCount: number;
  /** Completed sales recorded on the Sales page. */
  saleCount: number;
  /** Orders and sales, less what returns credited. */
  totalSpent: number;
};

export type CustomerSummary = {
  metrics: { averageValue: number; newCustomers: number; returning: number; total: number };
  rows: CustomerRow[];
};
