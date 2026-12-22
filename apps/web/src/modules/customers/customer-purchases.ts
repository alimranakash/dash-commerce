import { moneyCents, saleDayOf, type ReportMoney } from "../sales/sale-daily-report";

/*
 * What a customer has bought, from both places a shop sells: storefront orders
 * and the sales staff record on the Sales page. The customer list, the
 * Customers report, the AI API's `/customers` and the Store Copilot all read a
 * customer's history through this one file, so none of them can show a
 * counter customer as someone who never bought anything while another shows
 * their spend.
 *
 * - An order is a purchase unless it was cancelled — the rule the list has
 *   always used.
 * - A sale is a purchase once it is completed: a draft has not been sold yet,
 *   a voided one never was, and a sale whose every unit came back is RETURNED.
 *   That is the Sales Report's own definition of a sale.
 * - What a sale's live returns credited is taken back off its total, so goods
 *   that came back are not counted as spent. A cancelled return gave nothing
 *   back and changes nothing.
 *
 * Pure, so `npm run verify:customer-purchases` can drive it without a database.
 */

/** Orders that are purchases. */
export const customerOrderWhere = { status: { not: "CANCELLED" as const } };

/** Sales that are purchases — and only this store's, whatever the customer row says. */
export function customerSaleWhere(storeId: string) {
  return { status: "COMPLETED" as const, storeId };
}

/**
 * The part of a customer `select` that reads their purchases, for every
 * repository that lists customers. Orders newest first, as the list has always
 * read them.
 */
export function customerPurchasesSelect(storeId: string) {
  return {
    orders: {
      orderBy: { createdAt: "desc" as const },
      select: {
        createdAt: true,
        currency: true,
        totalAmount: true
      },
      where: customerOrderWhere
    },
    sales: {
      orderBy: { saleDate: "desc" as const },
      select: {
        returns: {
          select: {
            creditAmount: true,
            status: true
          }
        },
        saleDate: true,
        total: true
      },
      where: customerSaleWhere(storeId)
    }
  };
}

export type CustomerPurchaseRecords = {
  orders: ReadonlyArray<{ createdAt: Date; totalAmount: ReportMoney }>;
  sales: ReadonlyArray<{
    returns: ReadonlyArray<{ creditAmount: ReportMoney; status: string }>;
    saleDate: Date;
    total: ReportMoney;
  }>;
};

export type CustomerPurchaseSummary = {
  /** The latest storefront order, as placed. */
  lastOrderAt: Date | null;
  /** The latest purchase of either kind. A sale is dated by its sale day, at noon UTC. */
  lastPurchaseAt: Date | null;
  orderCount: number;
  /** Orders and completed sales together. */
  purchaseCount: number;
  saleCount: number;
  /** Orders plus sales less what their live returns credited, in whole cents. */
  spentCents: number;
};

export function summarizeCustomerPurchases(
  records: CustomerPurchaseRecords
): CustomerPurchaseSummary {
  let spentCents = 0;
  let lastOrderAt: Date | null = null;
  let lastSaleAt: Date | null = null;

  for (const order of records.orders) {
    spentCents += moneyCents(order.totalAmount);
    lastOrderAt = later(lastOrderAt, order.createdAt);
  }

  for (const sale of records.sales) {
    const creditedCents = sale.returns
      .filter((saleReturn) => saleReturn.status === "COMPLETED")
      .reduce((sum, saleReturn) => sum + moneyCents(saleReturn.creditAmount), 0);

    spentCents += Math.max(moneyCents(sale.total) - creditedCents, 0);
    lastSaleAt = later(lastSaleAt, saleDayMoment(sale.saleDate));
  }

  return {
    lastOrderAt,
    lastPurchaseAt: later(lastOrderAt, lastSaleAt),
    orderCount: records.orders.length,
    purchaseCount: records.orders.length + records.sales.length,
    saleCount: records.sales.length,
    spentCents
  };
}

/** "1 order · 2 sales": where a customer's purchases came from, naming only the kinds they have. */
export function customerPurchaseBreakdown(
  summary: Pick<CustomerPurchaseSummary, "orderCount" | "saleCount">
) {
  return [
    summary.orderCount
      ? `${summary.orderCount} ${summary.orderCount === 1 ? "order" : "orders"}`
      : "",
    summary.saleCount ? `${summary.saleCount} ${summary.saleCount === 1 ? "sale" : "sales"}` : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * A sale's day as a moment. `saleDate` is midnight wherever the saving server
 * ran, so read as an instant it can fall on the day before; noon UTC of the
 * day it belongs to (`saleDayOf`) is that same date from UTC−11 to UTC+11.
 */
export function saleDayMoment(saleDate: Date) {
  return new Date(`${saleDayOf(saleDate)}T12:00:00.000Z`);
}

function later(current: Date | null, candidate: Date | null) {
  if (!candidate) return current;
  return !current || candidate.getTime() > current.getTime() ? candidate : current;
}
