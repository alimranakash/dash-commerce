import { prisma } from "@dash/db";
import { applySaleLoyaltyOptIn, reconcileSaleLoyalty } from "../loyalty/loyalty.sales";
import { prepareSaleLoyalty } from "../loyalty/loyalty.service";
import {
  adjustProductVariantStock,
  ensureProductVariantSchema,
  getProductVariantForSale,
  getProductVariantStock,
  productHasActiveVariants
} from "../products/product-variants.service";
import {
  countSalesForStore,
  getSaleByIdForStore,
  getSaleMetricsForStore,
  getSaleNumberExists,
  getSalesForStore,
  type SaleFilters
} from "./sale.repository";
import { parseSaleDate } from "./sale-date";
import { saleDiscountCents, saleExtraDiscountCents, type SaleDiscountType } from "./sale-discount";
import {
  centsToMoney as returnCentsToMoney,
  moneyToCents as storedMoneyToCents,
  SALE_LOCKED_BY_RETURNS_MESSAGE,
  salePaymentStatusFor,
  SaleReturnError
} from "./sale-return";
import { recordSalePaymentSchema, type RecordSalePaymentInput } from "./sale-return.schema";
import {
  createSaleSchema,
  updateSaleSchema,
  type CreateSaleInput,
  type SaleItemInput,
  type SalePaymentStatus,
  type UpdateSaleInput
} from "./sale.schema";

export { getSaleByIdForStore, getSaleMetricsForStore, getSalesForStore };
export type { SaleFilters };

type SaleContext = {
  organizationId: string;
  storeId: string;
  /** Who is saving, for the record of a customer's loyalty opt-in. */
  userId?: string | null | undefined;
};

type PreparedSaleItem = {
  discount: string;
  productId: string;
  productName: string;
  quantity: number;
  sku?: string;
  total: string;
  unitPrice: string;
  /** Set for a product sold by option: the line's stock is that variant's. */
  variantId?: string;
};

export async function createSale(context: SaleContext, input: CreateSaleInput) {
  const data = createSaleSchema.parse(input);

  if (data.status === "RETURNED") {
    throw new SaleReturnError(RECORD_A_RETURN_MESSAGE);
  }

  // Read before the transaction, as an order's are: the store's settings and
  // plan, never from inside it — and the variant tables' DDL with them.
  const loyalty = await prepareSaleLoyalty(context.storeId);
  await ensureProductVariantSchema();

  return prisma.$transaction(async (tx) => {
    if (data.customerId) {
      await assertCustomerBelongsToStore(tx, context.storeId, data.customerId);
    }

    const items = await prepareItems(tx, context.storeId, data.items);
    const totals = calculateTotals(items, data.discount, data.discountType, data.extraDiscount, data.tax, data.shipping, data.paidAmount);
    const saleNumber = await createSaleNumber(context.storeId);
    const shouldComplete = data.status === "COMPLETED";

    const sale = await tx.sale.create({
      data: {
        completedAt: shouldComplete ? new Date() : null,
        customerId: data.customerId ?? null,
        discount: totals.discount,
        dueAmount: totals.dueAmount,
        extraDiscount: totals.extraDiscount,
        notes: data.notes ?? null,
        organizationId: context.organizationId,
        paidAmount: totals.paidAmount,
        paymentMethod: data.paymentMethod,
        paymentStatus: totals.paymentStatus,
        saleDate: parseSaleDate(data.saleDate),
        saleNumber,
        saleType: data.saleType,
        shipping: totals.shipping,
        status: data.status,
        storeId: context.storeId,
        subtotal: totals.subtotal,
        tax: totals.tax,
        total: totals.total,
        items: {
          create: items
        }
      },
      include: {
        customer: true,
        items: true
      }
    });

    if (shouldComplete) {
      await decreaseProductStock(tx, context.organizationId, context.storeId, sale.id, items);
    }

    // The opt-in, then the points, in the sale's own transaction: a sale and
    // what it earned commit together or not at all.
    await applySaleLoyaltyOptIn(tx, context.storeId, saleOptIn(context, sale.id, data), loyalty);
    await reconcileSaleLoyalty(tx, context.storeId, sale.id, loyalty);

    return sale;
  });
}

export async function updateSale(context: SaleContext, saleId: string, input: UpdateSaleInput) {
  const data = updateSaleSchema.parse(input);
  const loyalty = await prepareSaleLoyalty(context.storeId);
  await ensureProductVariantSchema();

  return prisma.$transaction(async (tx) => {
    if (!(await lockSale(tx, context, saleId))) {
      return null;
    }

    const existing = await tx.sale.findFirst({
      where: {
        id: saleId,
        organizationId: context.organizationId,
        storeId: context.storeId
      },
      include: {
        items: true
      }
    });

    if (!existing) {
      return null;
    }

    await assertNoLiveReturns(tx, saleId);

    // A return is recorded line by line, with its refund and what went back on
    // the shelf; a status switched by hand would do none of that.
    if (data.status === "RETURNED" && existing.status !== "RETURNED") {
      throw new SaleReturnError(RECORD_A_RETURN_MESSAGE);
    }

    if (data.customerId) {
      await assertCustomerBelongsToStore(tx, context.storeId, data.customerId);
    }

    const items = await prepareItems(tx, context.storeId, data.items);
    const totals = calculateTotals(items, data.discount, data.discountType, data.extraDiscount, data.tax, data.shipping, data.paidAmount);
    const stockWasDeducted = existing.status === "COMPLETED";
    const shouldDeductStock = data.status === "COMPLETED";

    if (stockWasDeducted) {
      await restoreProductStock(tx, context.organizationId, context.storeId, saleId, existing.items);
    }

    await tx.saleItem.deleteMany({
      where: {
        saleId
      }
    });

    const sale = await tx.sale.update({
      where: {
        id: saleId
      },
      data: {
        completedAt: shouldDeductStock ? existing.completedAt ?? new Date() : null,
        customerId: data.customerId ?? null,
        discount: totals.discount,
        dueAmount: totals.dueAmount,
        extraDiscount: totals.extraDiscount,
        notes: data.notes ?? null,
        paidAmount: totals.paidAmount,
        paymentMethod: data.paymentMethod,
        paymentStatus: totals.paymentStatus,
        saleDate: parseSaleDate(data.saleDate),
        saleType: data.saleType,
        shipping: totals.shipping,
        status: data.status,
        subtotal: totals.subtotal,
        tax: totals.tax,
        total: totals.total,
        items: {
          create: items
        }
      },
      include: {
        customer: true,
        items: true
      }
    });

    if (shouldDeductStock) {
      await decreaseProductStock(tx, context.organizationId, context.storeId, sale.id, items);
    }

    // Every edit reconciles — status, payment, items, discount, customer and
    // the opt-in all move what the sale should have earned.
    await applySaleLoyaltyOptIn(tx, context.storeId, saleOptIn(context, sale.id, data), loyalty);
    await reconcileSaleLoyalty(tx, context.storeId, sale.id, loyalty);

    // What it was before this save, so the caller can tell a sale just completed
    // (which texts the customer their receipt) from one only being corrected.
    return { ...sale, previousStatus: existing.status };
  });
}

export async function voidSale(context: SaleContext, saleId: string) {
  const loyalty = await prepareSaleLoyalty(context.storeId);
  await ensureProductVariantSchema();

  return prisma.$transaction(async (tx) => {
    // Already cancelled is no match, so a second void writes nothing at all.
    if (!(await lockSale(tx, context, saleId, { status: { not: "CANCELLED" } }))) {
      return false;
    }

    const existing = await tx.sale.findFirst({
      where: {
        id: saleId,
        organizationId: context.organizationId,
        storeId: context.storeId
      },
      include: {
        items: true
      }
    });

    if (!existing || existing.status === "CANCELLED") {
      return false;
    }

    // Voiding would put back units a return already put back, and leave its refund standing.
    await assertNoLiveReturns(tx, saleId);

    if (existing.status === "COMPLETED") {
      await restoreProductStock(tx, context.organizationId, context.storeId, saleId, existing.items);
    }

    await tx.sale.update({
      where: {
        id: saleId
      },
      data: {
        completedAt: null,
        status: "CANCELLED"
      }
    });

    // A cancelled sale gives back what it earned — even with the programme
    // or the plan switched off since, as a cancelled order does.
    await reconcileSaleLoyalty(tx, context.storeId, saleId, loyalty);

    return true;
  });
}

/** A delete the sale's state does not allow, said to the seller as it is. */
export class SaleDeleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaleDeleteError";
  }
}

/**
 * Removes a draft or a cancelled sale for good, lines and all. Only those two:
 * a draft never moved stock, money or points, and a cancelled sale has already
 * given all of it back when it was voided, so deleting either changes nothing
 * but the list. A live sale is voided first, because voiding is what puts its
 * stock and points back. A sale with any return on record is kept, cancelled,
 * as the record of what was handed back. Its stock movements stay too: they are
 * the product's history, not the sale's.
 */
export async function deleteSale(context: SaleContext, saleId: string) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockSale(tx, context, saleId))) {
      throw new SaleDeleteError("Sale not found.");
    }

    const sale = await tx.sale.findFirst({
      select: {
        _count: { select: { returns: true } },
        saleNumber: true,
        status: true
      },
      where: {
        id: saleId,
        organizationId: context.organizationId,
        storeId: context.storeId
      }
    });

    if (!sale) {
      throw new SaleDeleteError("Sale not found.");
    }

    if (sale.status !== "DRAFT" && sale.status !== "CANCELLED") {
      throw new SaleDeleteError(`${sale.saleNumber} is ${sale.status.toLowerCase()}: void it first, which puts its items back in stock, then delete it.`);
    }

    if (sale._count.returns > 0) {
      throw new SaleDeleteError(`${sale.saleNumber} has returns on record, so it is kept as a cancelled sale.`);
    }

    await tx.sale.delete({
      where: {
        id: saleId
      }
    });

    return { saleNumber: sale.saleNumber };
  });
}

/**
 * Takes a payment on a completed sale without reopening it: the amount is
 * added to what was paid and taken off what is owed, never more than is owed.
 *
 * This is how a balance is settled on a sale its returns have locked — an
 * edit would rebuild the lines the returns name — and it touches nothing but
 * the payment: not the lines, not the stock, not the payment method, which
 * stays the one the sale was made with. The points follow, since a sale
 * earns once it is paid.
 */
export async function recordSalePayment(context: SaleContext, saleId: string, input: RecordSalePaymentInput) {
  const data = recordSalePaymentSchema.parse(input);
  const amountCents = storedMoneyToCents(data.amount) ?? 0;
  const loyalty = await prepareSaleLoyalty(context.storeId);

  return prisma.$transaction(async (tx) => {
    if (!(await lockSale(tx, context, saleId))) {
      throw new SaleReturnError("Sale not found.");
    }

    const sale = await tx.sale.findFirst({
      select: {
        dueAmount: true,
        paidAmount: true,
        status: true
      },
      where: {
        id: saleId,
        organizationId: context.organizationId,
        storeId: context.storeId
      }
    });

    if (!sale) {
      throw new SaleReturnError("Sale not found.");
    }

    if (sale.status !== "COMPLETED" && sale.status !== "RETURNED") {
      throw new SaleReturnError("Only a completed sale can take a payment.");
    }

    const dueCents = storedMoneyToCents(sale.dueAmount) ?? 0;

    if (dueCents <= 0) {
      throw new SaleReturnError("Nothing is owed on this sale.");
    }

    if (amountCents > dueCents) {
      throw new SaleReturnError(`Only ${returnCentsToMoney(dueCents)} is still owed on this sale.`);
    }

    const paidCents = (storedMoneyToCents(sale.paidAmount) ?? 0) + amountCents;
    const remainingCents = dueCents - amountCents;

    await tx.sale.update({
      data: {
        dueAmount: returnCentsToMoney(remainingCents),
        paidAmount: returnCentsToMoney(paidCents),
        paymentStatus: salePaymentStatusFor(paidCents, remainingCents)
      },
      where: {
        id: saleId
      }
    });

    await reconcileSaleLoyalty(tx, context.storeId, saleId, loyalty);

    return { amountCents, dueCents: remainingCents, paidCents };
  });
}

const RECORD_A_RETURN_MESSAGE =
  "To take items back, record a return from the sale's page — it puts them back in stock and records the refund.";

/**
 * Refuses an edit or a void of a sale its live returns depend on. Read under
 * the sale's row lock, which recording a return also takes, so a return and an
 * edit of one sale can never interleave.
 */
async function assertNoLiveReturns(tx: TransactionClient, saleId: string) {
  const live = await tx.saleReturn.count({
    where: {
      saleId,
      status: "COMPLETED"
    }
  });

  if (live > 0) {
    throw new SaleReturnError(SALE_LOCKED_BY_RETURNS_MESSAGE);
  }
}

function saleOptIn(
  context: SaleContext,
  saleId: string,
  data: { customerId?: string | undefined; loyaltyOptIn: "in" | "keep" | "out" }
) {
  return {
    choice: data.loyaltyOptIn,
    customerId: data.customerId ?? null,
    saleId,
    userId: context.userId ?? null
  };
}

/**
 * Takes the sale's row lock before its current state is read, as
 * `reconcileSaleLoyalty` does: two edits or voids of one sale — a second tab,
 * a second till — then run one after the other, the second reading what the
 * first committed, so the same units are never put back on the shelf twice.
 */
async function lockSale(
  tx: TransactionClient,
  context: SaleContext,
  saleId: string,
  where: { status?: { not: "CANCELLED" } } = {}
) {
  const locked = await tx.sale.updateMany({
    data: {
      updatedAt: new Date()
    },
    where: {
      id: saleId,
      organizationId: context.organizationId,
      storeId: context.storeId,
      ...where
    }
  });

  return locked.count === 1;
}

async function createSaleNumber(storeId: string) {
  const count = await countSalesForStore(storeId);

  for (let offset = 1; offset < 20; offset += 1) {
    const saleNumber = `SALE-${String(count + offset).padStart(6, "0")}`;
    if (!(await getSaleNumberExists(storeId, saleNumber))) {
      return saleNumber;
    }
  }

  return `SALE-${Date.now()}`;
}

async function assertCustomerBelongsToStore(tx: TransactionClient, storeId: string, customerId: string) {
  const customer = await tx.customer.findFirst({
    where: {
      id: customerId,
      storeId
    },
    select: {
      id: true
    }
  });

  if (!customer) {
    throw new Error("Customer not found for this store.");
  }
}

async function prepareItems(tx: TransactionClient, storeId: string, items: SaleItemInput[]) {
  const prepared: PreparedSaleItem[] = [];

  for (const item of items) {
    const product = await tx.product.findFirst({
      where: {
        id: item.productId,
        storeId
      },
      select: {
        id: true,
        price: true,
        sku: true,
        title: true
      }
    });

    if (!product) {
      throw new Error("Selected product was not found for this store.");
    }

    const unitPriceCents = moneyToCents(item.unitPrice);
    const discountCents = Math.min(moneyToCents(item.discount), unitPriceCents * item.quantity);
    const totalCents = Math.max(unitPriceCents * item.quantity - discountCents, 0);
    const line = {
      discount: centsToMoney(discountCents),
      productId: product.id,
      quantity: item.quantity,
      total: centsToMoney(totalCents),
      unitPrice: centsToMoney(unitPriceCents)
    };

    // A product sold by option is only ever sold as one of them — its stock
    // lives on the variants, as checkout and order entry already keep it.
    if (!(await productHasActiveVariants(tx, storeId, product.id))) {
      prepared.push({ ...line, productName: product.title, ...(product.sku ? { sku: product.sku } : {}) });
      continue;
    }

    if (!item.variantId) {
      throw new Error(`Choose which option of ${product.title} was sold.`);
    }

    const variant = await getProductVariantForSale(tx, storeId, product.id, item.variantId);
    const sku = variant.sku ?? product.sku;

    prepared.push({
      ...line,
      productName: `${product.title} - ${variant.title}`,
      ...(sku ? { sku } : {}),
      variantId: variant.id
    });
  }

  return prepared;
}

function calculateTotals(
  items: PreparedSaleItem[],
  discount: string,
  discountType: SaleDiscountType,
  extraDiscount: string,
  tax: string,
  shipping: string,
  paidAmount: string
) {
  const subtotalCents = items.reduce((total, item) => total + moneyToCents(item.total), 0);
  // A percentage is applied to this subtotal, the server's own, and stored as the amount it came to.
  const discountCents = saleDiscountCents(subtotalCents, discount, discountType);
  // Money on top, never past what the first discount left; both are stored as one discount.
  const extraCents = saleExtraDiscountCents(subtotalCents, discountCents, extraDiscount);
  const taxCents = moneyToCents(tax);
  const shippingCents = moneyToCents(shipping);
  const totalCents = Math.max(subtotalCents - discountCents - extraCents + taxCents + shippingCents, 0);
  const paidCents = Math.min(moneyToCents(paidAmount), totalCents);
  const dueCents = Math.max(totalCents - paidCents, 0);

  return {
    discount: centsToMoney(discountCents + extraCents),
    dueAmount: centsToMoney(dueCents),
    extraDiscount: centsToMoney(extraCents),
    paidAmount: centsToMoney(paidCents),
    paymentStatus: paymentStatusFromCents(totalCents, paidCents),
    shipping: centsToMoney(shippingCents),
    subtotal: centsToMoney(subtotalCents),
    tax: centsToMoney(taxCents),
    total: centsToMoney(totalCents)
  };
}

async function decreaseProductStock(
  tx: TransactionClient,
  organizationId: string,
  storeId: string,
  saleId: string,
  items: PreparedSaleItem[]
) {
  for (const item of items) {
    if (item.variantId) {
      // The rule checkout's decrement uses: an option set to keep selling past
      // zero may go under, any other may not.
      const variant = await getProductVariantForSale(tx, storeId, item.productId, item.variantId);

      if (!variant.continueSelling && variant.stockQuantity < item.quantity) {
        throw new Error(`${item.productName} does not have enough stock.`);
      }

      if ((await adjustProductVariantStock(tx, storeId, item.productId, item.variantId, -item.quantity)) !== 1) {
        throw new Error(`${item.productName} does not have enough stock.`);
      }
      await tx.stockMovement.create({
        data: {
          createdBy: null,
          newQuantity: variant.stockQuantity - item.quantity,
          notes: `Option ${variant.title} — the quantities are the option's own stock.`,
          organizationId,
          previousQuantity: variant.stockQuantity,
          productId: item.productId,
          quantityChange: -item.quantity,
          reason: "Sale completed",
          sourceId: saleId,
          sourceType: "SALE",
          storeId,
          type: "STOCK_OUT"
        }
      });
      continue;
    }

    // One statement, as checkout's and order entry's decrement is: the floor is
    // checked against the row as it stands, so units another till or an online
    // order took a moment ago are counted rather than written over.
    const taken = await tx.product.updateMany({
      where: {
        id: item.productId,
        stockQuantity: {
          gte: item.quantity
        },
        storeId
      },
      data: {
        stockQuantity: {
          decrement: item.quantity
        }
      }
    });

    if (taken.count !== 1) {
      throw new Error(`${item.productName} does not have enough stock.`);
    }

    const newQuantity = await productStockQuantity(tx, storeId, item.productId);
    const previousQuantity = newQuantity + item.quantity;

    await tx.stockMovement.create({
      data: {
        createdBy: null,
        newQuantity,
        notes: null,
        organizationId,
        previousQuantity,
        productId: item.productId,
        quantityChange: -item.quantity,
        reason: "Sale completed",
        sourceId: saleId,
        sourceType: "SALE",
        storeId,
        type: "STOCK_OUT"
      }
    });
  }
}

async function restoreProductStock(
  tx: TransactionClient,
  organizationId: string,
  storeId: string,
  saleId: string,
  items: Array<{ productId: string; quantity: number; variantId?: string | null | undefined }>
) {
  for (const item of items) {
    // A line that took stock from an option gives it back there; a line written
    // before options were tracked on sales took it from the product, and gives
    // it back to the product below.
    if (item.variantId) {
      const variant = await getProductVariantStock(tx, storeId, item.productId, item.variantId);

      // The option was deleted since. There is no shelf to put it back on, and
      // refusing the edit over it would strand the sale — as order editing does.
      if (!variant) {
        continue;
      }

      await adjustProductVariantStock(tx, storeId, item.productId, item.variantId, item.quantity);
      await tx.stockMovement.create({
        data: {
          createdBy: null,
          newQuantity: variant.stockQuantity + item.quantity,
          notes: `Option ${variant.title} — the quantities are the option's own stock.`,
          organizationId,
          previousQuantity: variant.stockQuantity,
          productId: item.productId,
          quantityChange: item.quantity,
          reason: "Sale stock restored",
          sourceId: saleId,
          sourceType: "SALE",
          storeId,
          type: "STOCK_IN"
        }
      });
      continue;
    }

    // An increment, not a figure worked out from an earlier read, so an order
    // placed while this runs keeps the units it took.
    const returned = await tx.product.updateMany({
      where: {
        id: item.productId,
        storeId
      },
      data: {
        stockQuantity: {
          increment: item.quantity
        }
      }
    });

    // The product was deleted since: there is no shelf to put it back on.
    if (returned.count !== 1) {
      continue;
    }

    const newQuantity = await productStockQuantity(tx, storeId, item.productId);
    const previousQuantity = newQuantity - item.quantity;

    await tx.stockMovement.create({
      data: {
        createdBy: null,
        newQuantity,
        notes: null,
        organizationId,
        previousQuantity,
        productId: item.productId,
        quantityChange: item.quantity,
        reason: "Sale stock restored",
        sourceId: saleId,
        sourceType: "SALE",
        storeId,
        type: "STOCK_IN"
      }
    });
  }
}

/** The product's stock as this transaction now sees it: after its own change, under that change's row lock. */
async function productStockQuantity(tx: TransactionClient, storeId: string, productId: string) {
  const product = await tx.product.findFirst({
    where: {
      id: productId,
      storeId
    },
    select: {
      stockQuantity: true
    }
  });

  return product?.stockQuantity ?? 0;
}

function paymentStatusFromCents(totalCents: number, paidCents: number): SalePaymentStatus {
  if (paidCents <= 0) return "UNPAID";
  if (paidCents >= totalCents) return "PAID";
  return "PARTIAL";
}

function moneyToCents(value: string) {
  const [whole = "0", fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
}

function centsToMoney(value: number) {
  return (value / 100).toFixed(2);
}

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
