import { prisma } from "@dash/db";
import type { Prisma } from "@dash/db";
import {
  dailyReportWhere,
  dailyTransactionOrder,
  type DailyReportScope,
  type DailySalesFacts,
  type DailyTransactionRecord,
  type ReportRange
} from "./sale-daily-report";
import type { SalePaymentFilter, SaleStatus, SaleType } from "./sale.schema";

export type SaleFilters = {
  dateFrom?: string;
  dateTo?: string;
  payment?: SalePaymentFilter | "ALL";
  saleType?: SaleType | "ALL";
  search?: string;
  status?: SaleStatus | "ALL";
};

export const saleInclude = {
  customer: true,
  items: {
    orderBy: {
      productName: "asc"
    }
  },
  // Cancelled ones too: the sale page lists every return ever recorded on it.
  returns: {
    orderBy: {
      createdAt: "asc"
    },
    select: {
      creditAmount: true,
      dueReduction: true,
      id: true,
      items: {
        select: {
          quantity: true,
          saleItemId: true
        }
      },
      refundAmount: true,
      refundMethod: true,
      returnDate: true,
      returnNumber: true,
      status: true
    }
  }
} as const;

export async function getSalesForStore(organizationId: string, storeId: string, filters: SaleFilters = {}) {
  const query = filters.search?.trim();
  const dateRange = dateFilter(filters.dateFrom, filters.dateTo);
  const paymentWhere = salePaymentWhere(filters.payment);

  return prisma.sale.findMany({
    where: {
      organizationId,
      storeId,
      // Under AND so DUE's own status rule cannot overwrite the status filter's.
      ...(paymentWhere ? { AND: [paymentWhere] } : {}),
      ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
      ...(filters.saleType && filters.saleType !== "ALL" ? { saleType: filters.saleType } : {}),
      ...(dateRange ? { saleDate: dateRange } : {}),
      ...(query
        ? {
            OR: [
              { saleNumber: { contains: query, mode: "insensitive" } },
              { customer: { name: { contains: query, mode: "insensitive" } } },
              { customer: { phone: { contains: query, mode: "insensitive" } } }
            ]
          }
        : {})
    },
    include: {
      // Live returns lock a sale's edit and void, so the list hides both for it.
      _count: {
        select: {
          returns: {
            where: {
              status: "COMPLETED"
            }
          }
        }
      },
      customer: true,
      // What was bought, for the list's Products column: names, quantities, and
      // whether the name ends in an option ("Title - Black / L").
      items: {
        orderBy: {
          productName: "asc"
        },
        select: {
          productName: true,
          quantity: true,
          variantId: true
        }
      }
    },
    // saleDate is a day, not a moment: within one day, the latest sale first.
    orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }]
  });
}

/**
 * PAID, PARTIAL and UNPAID are the stored payment status. DUE is a sale still
 * owed money: a balance above zero on a sale that was not cancelled. That is
 * the same set of sales the "Pending Payments" card adds up, so the Due column
 * of a DUE list totals that card.
 */
function salePaymentWhere(payment: SaleFilters["payment"]): Prisma.SaleWhereInput | null {
  if (!payment || payment === "ALL") return null;
  if (payment === "DUE") return { dueAmount: { gt: 0 }, status: { not: "CANCELLED" } };
  return { paymentStatus: payment };
}

export async function getSaleByIdForStore(organizationId: string, storeId: string, saleId: string) {
  return prisma.sale.findFirst({
    where: {
      id: saleId,
      organizationId,
      storeId
    },
    include: saleInclude
  });
}

export async function getSaleMetricsForStore(organizationId: string, storeId: string) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const activeWhere = { organizationId, status: { not: "CANCELLED" as const }, storeId };
  const [total, today, month, pending] = await Promise.all([
    prisma.sale.aggregate({ _sum: { total: true }, where: activeWhere }),
    prisma.sale.aggregate({ _sum: { total: true }, where: { ...activeWhere, saleDate: { gte: todayStart, lt: tomorrow } } }),
    prisma.sale.aggregate({ _sum: { total: true }, where: { ...activeWhere, saleDate: { gte: monthStart, lt: nextMonth } } }),
    prisma.sale.aggregate({ _sum: { dueAmount: true }, where: { organizationId, paymentStatus: { in: ["PARTIAL", "UNPAID"] }, status: { not: "CANCELLED" }, storeId } })
  ]);

  return {
    pendingPayments: pending._sum.dueAmount?.toString() ?? "0",
    thisMonth: month._sum.total?.toString() ?? "0",
    today: today._sum.total?.toString() ?? "0",
    total: total._sum.total?.toString() ?? "0"
  };
}

/**
 * One business day's sums, added up by the database: by status, by payment
 * method, the line discounts, and what is still owed up to that day. No sale
 * row leaves the database for these — only the transaction table reads rows.
 */
export async function getDailySalesFacts(
  scope: DailyReportScope,
  range: ReportRange
): Promise<DailySalesFacts> {
  const where = dailyReportWhere(scope, range);
  const [byStatus, byMethod, byDate, lines, withDue, outstanding] = await Promise.all([
    prisma.sale.groupBy({
      _count: { _all: true },
      _sum: {
        discount: true,
        dueAmount: true,
        paidAmount: true,
        shipping: true,
        subtotal: true,
        tax: true,
        total: true
      },
      by: ["status"],
      where: where.inPeriod
    }),
    prisma.sale.groupBy({
      _count: { _all: true },
      _sum: {
        dueAmount: true,
        paidAmount: true,
        total: true
      },
      by: ["paymentMethod"],
      where: where.completed
    }),
    // One row per stored sale date: at most a few per day of the period.
    prisma.sale.groupBy({
      _count: { _all: true },
      _sum: {
        dueAmount: true,
        paidAmount: true,
        total: true
      },
      by: ["saleDate"],
      where: where.completed
    }),
    prisma.saleItem.aggregate({
      _sum: {
        discount: true
      },
      where: {
        sale: where.completed
      }
    }),
    prisma.sale.count({
      where: where.completedWithDue
    }),
    prisma.sale.aggregate({
      _count: { _all: true },
      _sum: {
        dueAmount: true
      },
      where: where.outstanding
    })
  ]);

  return {
    byDate: byDate.map((row) => ({
      count: row._count._all,
      saleDate: row.saleDate,
      sums: row._sum
    })),
    byMethod: byMethod.map((row) => ({
      count: row._count._all,
      method: row.paymentMethod,
      sums: row._sum
    })),
    byStatus: byStatus.map((row) => ({
      count: row._count._all,
      status: row.status,
      sums: row._sum
    })),
    completedLineDiscount: lines._sum.discount,
    completedWithDue: withDue,
    outstanding: { count: outstanding._count._all, dueAmount: outstanding._sum.dueAmount }
  };
}

/** One page of the period's sales, by day and then oldest first, with the customer's name and nothing else of theirs. */
export async function getDailySaleTransactions(
  scope: DailyReportScope,
  range: ReportRange,
  page: { skip: number; take: number }
): Promise<DailyTransactionRecord[]> {
  return prisma.sale.findMany({
    orderBy: dailyTransactionOrder(range),
    select: {
      completedAt: true,
      createdAt: true,
      customer: {
        select: {
          name: true
        }
      },
      dueAmount: true,
      id: true,
      paidAmount: true,
      paymentMethod: true,
      saleDate: true,
      saleNumber: true,
      status: true,
      total: true
    },
    skip: page.skip,
    take: page.take,
    where: dailyReportWhere(scope, range).transactions
  });
}

export async function countSalesForStore(storeId: string) {
  return prisma.sale.count({
    where: {
      storeId
    }
  });
}

export async function getSaleNumberExists(storeId: string, saleNumber: string) {
  const sale = await prisma.sale.findFirst({
    where: {
      saleNumber,
      storeId
    },
    select: {
      id: true
    }
  });

  return Boolean(sale);
}

function dateFilter(dateFrom?: string, dateTo?: string) {
  if (!dateFrom && !dateTo) return undefined;

  return {
    ...(dateFrom ? { gte: new Date(`${dateFrom}T00:00:00`) } : {}),
    ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59`) } : {})
  };
}
