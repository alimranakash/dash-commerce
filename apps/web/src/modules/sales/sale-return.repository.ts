import { prisma } from "@dash/db";
import type { Prisma } from "@dash/db";
import { parseReportDay, saleDateWindow, type DailyReturnFacts } from "./sale-daily-report";

/** The store the session resolved, and the only thing a returns query may be scoped by. */
export type SaleReturnScope = { organizationId: string; storeId: string };

export type SaleReturnFilters = {
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  status?: "ALL" | "CANCELLED" | "COMPLETED";
};

const listSelect = {
  createdAt: true,
  creditAmount: true,
  customer: {
    select: {
      name: true,
      phone: true
    }
  },
  dueReduction: true,
  id: true,
  items: {
    select: {
      quantity: true,
      restock: true
    }
  },
  reason: true,
  refundAmount: true,
  refundMethod: true,
  returnDate: true,
  returnNumber: true,
  sale: {
    select: {
      id: true,
      saleNumber: true
    }
  },
  status: true
} as const satisfies Prisma.SaleReturnSelect;

export async function getSaleReturnsForStore(
  scope: SaleReturnScope,
  filters: SaleReturnFilters = {}
) {
  return prisma.saleReturn.findMany({
    orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
    select: listSelect,
    take: 500,
    where: saleReturnListWhere(scope, filters)
  });
}

/**
 * The cards above the list, over the same filters as the list: what live
 * returns gave back, and how many units went back on the shelf. A cancelled
 * return gave everything back again, so it counts in none of them.
 */
export async function getSaleReturnTotals(scope: SaleReturnScope, filters: SaleReturnFilters = {}) {
  const where = { ...saleReturnListWhere(scope, filters), status: "COMPLETED" as const };
  const [money, units, restocked] = await Promise.all([
    prisma.saleReturn.aggregate({
      _count: { _all: true },
      _sum: { creditAmount: true, dueReduction: true, refundAmount: true },
      where
    }),
    prisma.saleReturnItem.aggregate({ _sum: { quantity: true }, where: { saleReturn: where } }),
    prisma.saleReturnItem.aggregate({
      _sum: { quantity: true },
      where: { restock: true, saleReturn: where }
    })
  ]);

  return {
    count: money._count._all,
    credit: money._sum.creditAmount?.toString() ?? "0",
    dueReduction: money._sum.dueReduction?.toString() ?? "0",
    refunded: money._sum.refundAmount?.toString() ?? "0",
    restockedUnits: restocked._sum.quantity ?? 0,
    units: units._sum.quantity ?? 0
  };
}

export async function getSaleReturnByIdForStore(scope: SaleReturnScope, returnId: string) {
  return prisma.saleReturn.findFirst({
    include: {
      customer: {
        select: {
          email: true,
          id: true,
          name: true,
          phone: true
        }
      },
      items: {
        orderBy: {
          productName: "asc"
        }
      },
      sale: {
        select: {
          dueAmount: true,
          id: true,
          paidAmount: true,
          paymentMethod: true,
          saleDate: true,
          saleNumber: true,
          shipping: true,
          status: true,
          total: true
        }
      }
    },
    where: {
      id: returnId,
      organizationId: scope.organizationId,
      storeId: scope.storeId
    }
  });
}

/** The sale a return is being written against: its lines and every live return already on it. */
export async function getReturnableSaleForStore(scope: SaleReturnScope, saleId: string) {
  return prisma.sale.findFirst({
    include: {
      customer: {
        select: {
          name: true,
          phone: true
        }
      },
      items: {
        orderBy: {
          productName: "asc"
        }
      },
      returns: {
        include: {
          items: true
        },
        where: {
          status: "COMPLETED"
        }
      }
    },
    where: {
      id: saleId,
      organizationId: scope.organizationId,
      storeId: scope.storeId
    }
  });
}

/**
 * Completed sales the seller can pick to return from, newest first — matched
 * by sale number or the customer's name or phone. Their lines and live returns
 * come too, so the picker can leave out a sale that has nothing left to return.
 */
export async function findReturnableSales(scope: SaleReturnScope, search: string) {
  const query = search.trim();

  return prisma.sale.findMany({
    orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
    select: {
      createdAt: true,
      customer: {
        select: {
          name: true,
          phone: true
        }
      },
      id: true,
      items: {
        select: {
          id: true,
          productName: true,
          quantity: true
        }
      },
      returns: {
        select: {
          items: {
            select: {
              quantity: true,
              saleItemId: true
            }
          }
        },
        where: {
          status: "COMPLETED"
        }
      },
      saleDate: true,
      saleNumber: true,
      total: true
    },
    take: 30,
    where: {
      organizationId: scope.organizationId,
      status: "COMPLETED",
      storeId: scope.storeId,
      ...(query
        ? {
            OR: [
              { saleNumber: { contains: query, mode: "insensitive" } },
              { customer: { name: { contains: query, mode: "insensitive" } } },
              { customer: { phone: { contains: query, mode: "insensitive" } } }
            ]
          }
        : {})
    }
  });
}

/**
 * The Sales Report's returns: live returns whose return date falls in the
 * period, matched by the same day window the report matches sale dates by.
 */
export async function getDailyReturnFacts(
  scope: SaleReturnScope,
  range: { from: string; to: string }
): Promise<DailyReturnFacts> {
  const totals = await prisma.saleReturn.aggregate({
    _count: { _all: true },
    _sum: { creditAmount: true, dueReduction: true, refundAmount: true },
    where: {
      organizationId: scope.organizationId,
      returnDate: saleDateWindow(range.from, range.to),
      status: "COMPLETED",
      storeId: scope.storeId
    }
  });

  return { count: totals._count._all, sums: totals._sum };
}

/** Who recorded and who cancelled, by name — the only thing of a user's a return page shows. */
export async function getSaleReturnPeople(userIds: ReadonlyArray<string | null>) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];

  if (ids.length === 0) {
    return new Map<string, string>();
  }

  const users = await prisma.user.findMany({
    select: {
      email: true,
      id: true,
      name: true
    },
    where: {
      id: {
        in: ids
      }
    }
  });

  return new Map(
    users.map((user) => [user.id, user.name?.trim() || user.email || "A team member"])
  );
}

function saleReturnListWhere(
  scope: SaleReturnScope,
  filters: SaleReturnFilters
): Prisma.SaleReturnWhereInput {
  const query = filters.search?.trim();
  const dateRange = dayRange(filters.dateFrom, filters.dateTo);

  return {
    organizationId: scope.organizationId,
    storeId: scope.storeId,
    ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(dateRange ? { returnDate: dateRange } : {}),
    ...(query
      ? {
          OR: [
            { returnNumber: { contains: query, mode: "insensitive" } },
            { sale: { saleNumber: { contains: query, mode: "insensitive" } } },
            { customer: { name: { contains: query, mode: "insensitive" } } },
            { customer: { phone: { contains: query, mode: "insensitive" } } },
            { items: { some: { productName: { contains: query, mode: "insensitive" } } } }
          ]
        }
      : {})
  };
}

/**
 * `returnDate` is stored as `saleDate` is, so a day is matched the way the
 * Sales Report matches one — by `saleDateWindow`, which finds a day saved on a
 * server in any timezone. A bound that is not a day is ignored.
 */
function dayRange(dateFrom?: string, dateTo?: string) {
  const from = dateFrom ? parseReportDay(dateFrom) : null;
  const to = dateTo ? parseReportDay(dateTo) : null;

  if (!from && !to) return undefined;

  return {
    ...(from ? { gte: saleDateWindow(from).gte } : {}),
    ...(to ? { lt: saleDateWindow(to).lt } : {})
  };
}
