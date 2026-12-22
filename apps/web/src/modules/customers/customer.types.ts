export type CustomerRow = {
  /** Their most recent address in this store, as one line, or null when none was ever given. */
  address: string | null;
  createdAt: Date;
  currency: string;
  email: string | null;
  id: string;
  lastOrderAt: Date | null;
  /** The customer's loyalty membership in this store, or null when they never joined. */
  loyalty: { points: number; suspended: boolean } | null;
  name: string;
  orderCount: number;
  phone: string;
  totalSpent: number;
};

export type CustomerSummary = {
  metrics: { averageValue: number; newCustomers: number; returning: number; total: number };
  rows: CustomerRow[];
};
