import { prisma } from "@dash/db";
import {
  counterRevenueWhere,
  counterSoldWhere,
  onlineRevenueWhere,
  type DashboardClock,
  type DashboardScope
} from "./dashboard-revenue";

/** What the dashboard needs to know about its store: whose it is, and which clock it keeps. */
export async function getDashboardStoreRecord(storeId: string) {
  return prisma.store.findUnique({
    where: {
      id: storeId
    },
    select: {
      id: true,
      organizationId: true,
      timezone: true
    }
  });
}

export async function getDashboardMetricsRecord(scope: DashboardScope, clock: DashboardClock) {
  const { storeId } = scope;
  const today = { from: clock.today, to: clock.today };
  const thisMonth = { from: clock.monthStart, to: clock.today };

  const [
    todayOnline,
    todaySales,
    thisMonthOnline,
    thisMonthSales,
    totalOrders,
    pendingOrders,
    totalProducts,
    lowStockProducts
  ] = await Promise.all([
    prisma.order.aggregate({
      _sum: {
        totalAmount: true
      },
      where: onlineRevenueWhere(storeId, today, clock.timeZone)
    }),
    prisma.sale.aggregate({
      _sum: {
        total: true
      },
      where: counterRevenueWhere(scope, today)
    }),
    prisma.order.aggregate({
      _sum: {
        totalAmount: true
      },
      where: onlineRevenueWhere(storeId, thisMonth, clock.timeZone)
    }),
    prisma.sale.aggregate({
      _sum: {
        total: true
      },
      where: counterRevenueWhere(scope, thisMonth)
    }),
    prisma.order.count({
      where: {
        storeId
      }
    }),
    prisma.order.count({
      where: {
        status: {
          in: ["PENDING", "CONFIRMED"]
        },
        storeId
      }
    }),
    prisma.product.count({
      where: {
        storeId
      }
    }),
    prisma.product.count({
      where: {
        storeId,
        lowStockThreshold: {
          gt: 0
        },
        stockQuantity: {
          gt: 0,
          lte: prisma.product.fields.lowStockThreshold
        }
      }
    })
  ]);

  return {
    lowStockProducts,
    pendingOrders,
    revenue: {
      thisMonth: { online: thisMonthOnline._sum.totalAmount, sales: thisMonthSales._sum.total },
      today: { online: todayOnline._sum.totalAmount, sales: todaySales._sum.total }
    },
    totalOrders,
    totalProducts
  };
}

/**
 * The chart's days: each revenue order's instant and amount, and completed
 * sales summed per stored sale day (a handful of rows a day at most).
 */
export async function getRevenueTrendRecords(scope: DashboardScope, clock: DashboardClock) {
  const range = { from: clock.trendFrom, to: clock.today };
  const [orders, sales] = await Promise.all([
    prisma.order.findMany({
      where: onlineRevenueWhere(scope.storeId, range, clock.timeZone),
      select: {
        createdAt: true,
        totalAmount: true
      }
    }),
    prisma.sale.groupBy({
      _sum: {
        total: true
      },
      by: ["saleDate"],
      where: counterRevenueWhere(scope, range)
    })
  ]);

  return {
    orders,
    range,
    sales: sales.map((row) => ({ saleDate: row.saleDate, total: row._sum.total }))
  };
}

export async function getRecentOrdersRecord(storeId: string, take = 6) {
  return prisma.order.findMany({
    where: {
      storeId
    },
    orderBy: {
      createdAt: "desc"
    },
    select: {
      createdAt: true,
      currency: true,
      customerName: true,
      id: true,
      orderNumber: true,
      status: true,
      totalAmount: true
    },
    take
  });
}

/**
 * Units sold per product, from orders and from sales. Grouped in full rather
 * than top-N per side: a product fifth in both lists can be first in the sum.
 * One row per product ever sold, which a catalogue bounds.
 */
export async function getProductSalesRecords(scope: DashboardScope) {
  const [online, sales] = await Promise.all([
    prisma.orderItem.groupBy({
      _sum: {
        quantity: true,
        total: true
      },
      by: ["productId"],
      where: {
        order: {
          storeId: scope.storeId,
          status: {
            not: "CANCELLED"
          }
        },
        productId: {
          not: null
        }
      }
    }),
    prisma.saleItem.groupBy({
      _sum: {
        quantity: true,
        total: true
      },
      by: ["productId"],
      where: {
        sale: counterSoldWhere(scope)
      }
    })
  ]);

  return {
    online: online.flatMap((group) =>
      group.productId
        ? [
            {
              productId: group.productId,
              quantity: group._sum.quantity ?? 0,
              revenue: group._sum.total
            }
          ]
        : []
    ),
    sales: sales.map((group) => ({
      productId: group.productId,
      quantity: group._sum.quantity ?? 0,
      revenue: group._sum.total
    }))
  };
}

export async function getProductTitlesRecord(storeId: string, productIds: string[]) {
  return prisma.product.findMany({
    where: {
      id: {
        in: productIds
      },
      storeId
    },
    select: {
      id: true,
      title: true
    }
  });
}

export async function getLowStockProductsRecord(storeId: string, take = 6) {
  return prisma.product.findMany({
    where: {
      storeId,
      lowStockThreshold: {
        gt: 0
      },
      stockQuantity: {
        gt: 0,
        lte: prisma.product.fields.lowStockThreshold
      }
    },
    orderBy: [
      {
        stockQuantity: "asc"
      },
      {
        updatedAt: "desc"
      }
    ],
    select: {
      id: true,
      lowStockThreshold: true,
      stockQuantity: true,
      title: true
    },
    take
  });
}
