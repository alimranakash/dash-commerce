import { prisma } from "@dash/db";
import { COUNTER_ADDRESS_COUNTRY, COUNTER_ADDRESS_DISTRICT } from "./customer-address";

export type CustomerPageQuery = {
  /** The id of the last customer on the previous page. */
  cursor?: string | undefined;
  /** Matched against name, phone and email, case-insensitively. */
  search?: string | undefined;
  storeId: string;
  take: number;
};

/**
 * A page of customers, for callers that cannot hold the whole list.
 *
 * The sibling of `getCustomerRecordsForStore` rather than a replacement,
 * following `getProductPageForStore` exactly: the dashboard reads the customer
 * list whole and is fine doing so, while the external AI API has to walk it.
 * Same store scoping and the same order-shaped select, so both produce the same
 * row and there is only one place customers are read from.
 *
 * Cursor rather than offset: a list being added to while it is walked would
 * silently skip or repeat rows under `skip`/`take`. `id` takes part in the
 * ordering so the cursor stays stable when several customers share a
 * `createdAt`.
 */
export async function getCustomerPageForStore(query: CustomerPageQuery) {
  const search = query.search?.trim();

  return prisma.customer.findMany({
    where: {
      storeId: query.storeId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" as const } },
              { phone: { contains: search, mode: "insensitive" as const } },
              { email: { contains: search, mode: "insensitive" as const } }
            ]
          }
        : {})
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.take,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: {
      createdAt: true,
      email: true,
      id: true,
      name: true,
      phone: true,
      orders: {
        where: { status: { not: "CANCELLED" } },
        orderBy: { createdAt: "desc" },
        select: {
          createdAt: true,
          currency: true,
          totalAmount: true
        }
      }
    }
  });
}

/**
 * A customer as a picker shows them: who they are and this store's membership,
 * the same fields `getCustomerRecordsForStore` joins, without the order history.
 */
const customerPickSelect = {
  email: true,
  id: true,
  loyaltyMember: {
    select: {
      pointsBalance: true,
      storeId: true,
      suspendedAt: true
    }
  },
  name: true,
  phone: true
} as const;

export function findCustomerPickRecords(storeId: string, customerIds: string[]) {
  return prisma.customer.findMany({
    where: { id: { in: customerIds }, storeId },
    orderBy: { createdAt: "desc" },
    select: customerPickSelect
  });
}

/**
 * Every number the store holds, and nothing else. Numbers are stored as each
 * checkout typed them, so another spelling of one cannot be found with a
 * `where` on the column; the caller compares normalised keys instead. Two short
 * strings a row — far less than the sale page already reads for its picker.
 */
export function listCustomerPhonesForStore(storeId: string) {
  return prisma.customer.findMany({
    where: { storeId },
    select: { id: true, phone: true }
  });
}

/**
 * The customer and, when staff typed one, their address — one write, so there
 * is never a customer saved without the address they were given or an address
 * left without its customer.
 */
export function createCustomerRecord(data: {
  address?: string | undefined;
  name: string;
  phone: string;
  storeId: string;
}) {
  const { address, ...customer } = data;

  return prisma.customer.create({
    data: {
      ...customer,
      ...(address
        ? {
            addresses: {
              create: {
                addressLine1: address,
                country: COUNTER_ADDRESS_COUNTRY,
                district: COUNTER_ADDRESS_DISTRICT,
                name: customer.name,
                phone: customer.phone,
                storeId: customer.storeId
              }
            }
          }
        : {})
    },
    select: customerPickSelect
  });
}

/**
 * Each customer's most recent address in this store — from checkout, an order
 * or the counter — keyed by customer id. Limited to `customerIds` when given.
 */
export async function getLatestCustomerAddresses(storeId: string, customerIds?: string[]) {
  const rows = await prisma.address.findMany({
    where: {
      customerId: customerIds ? { in: customerIds } : { not: null },
      storeId
    },
    orderBy: { createdAt: "desc" },
    distinct: ["customerId"],
    select: {
      addressLine1: true,
      addressLine2: true,
      area: true,
      city: true,
      customerId: true,
      district: true,
      postalCode: true
    }
  });

  return new Map(rows.flatMap((row) => (row.customerId ? [[row.customerId, row] as const] : [])));
}

export async function getCustomerRecordsForStore(storeId: string) {
  return prisma.customer.findMany({
    where: { storeId },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      email: true,
      id: true,
      // Joined in this same query — one membership per customer at most — so
      // the loyalty column costs no query per row. `storeId` is read so the
      // service can refuse to show a membership that is not this store's.
      loyaltyMember: {
        select: {
          pointsBalance: true,
          storeId: true,
          suspendedAt: true
        }
      },
      name: true,
      phone: true,
      orders: {
        where: { status: { not: "CANCELLED" } },
        orderBy: { createdAt: "desc" },
        select: {
          createdAt: true,
          currency: true,
          totalAmount: true
        }
      }
    }
  });
}
