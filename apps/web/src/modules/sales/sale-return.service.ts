import { prisma } from "@dash/db";
import type { Prisma } from "@dash/db";
import { isUniqueConstraintError } from "../../lib/prisma-errors";
import { reconcileSaleLoyalty } from "../loyalty/loyalty.sales";
import { prepareSaleLoyalty } from "../loyalty/loyalty.service";
import {
  adjustProductVariantStock,
  ensureProductVariantSchema,
  getProductVariantStock
} from "../products/product-variants.service";
import {
  centsToMoney,
  checkSaleRefund,
  moneyToCents,
  priceSaleReturn,
  salePaymentStatusFor,
  saleReturnNumber,
  SaleReturnError,
  toSaleReturnFacts
} from "./sale-return";
import {
  findReturnableSales,
  getReturnableSaleForStore,
  getSaleReturnByIdForStore,
  getSaleReturnPeople,
  getSaleReturnsForStore,
  getSaleReturnTotals,
  type SaleReturnFilters,
  type SaleReturnScope
} from "./sale-return.repository";
import { createSaleReturnSchema, type CreateSaleReturnInput } from "./sale-return.schema";
import { saleDayOf } from "./sale-daily-report";
import { parseSaleDate } from "./sale-date";

export {
  findReturnableSales,
  getReturnableSaleForStore,
  getSaleReturnByIdForStore,
  getSaleReturnPeople,
  getSaleReturnsForStore,
  getSaleReturnTotals
};
export type { SaleReturnFilters, SaleReturnScope };

export type SaleReturnContext = SaleReturnScope & {
  /** Who is recording or cancelling — from the session, never the form. */
  userId?: string | null | undefined;
};

type TransactionClient = Prisma.TransactionClient;

type ShelfLine = {
  productId: string | null;
  productName: string;
  quantity: number;
  variantId: string | null;
};

/**
 * Records a return against a completed sale, in one transaction: the return
 * and its lines, the restocked units back on the shelf, the credit taken off
 * what the customer still owed, the sale marked returned once nothing is left
 * on it, and its loyalty points brought into line. All of it commits together
 * or none of it does.
 *
 * Nothing about money is taken from the browser but the refund typed in, and
 * that only up to what this return leaves refundable — see `priceSaleReturn`.
 * The sale's row lock is taken before anything is read, so two tills returning
 * from one sale at once run one after the other, and the second sees what the
 * first took back.
 */
export async function createSaleReturn(
  context: SaleReturnContext,
  saleId: string,
  input: CreateSaleReturnInput
) {
  const data = createSaleReturnSchema.parse(input);
  const returnDate = parseSaleDate(data.returnDate);
  const refundCents = moneyToCents(data.refundAmount) ?? 0;
  // Read before the transaction, as a sale's are: the programme's settings and
  // plan, and the variant tables' DDL, never from inside it.
  const loyalty = await prepareSaleLoyalty(context.storeId);
  await ensureProductVariantSchema();

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        if (!(await lockSale(tx, context, saleId))) {
          throw new SaleReturnError("Sale not found.");
        }

        const sale = await tx.sale.findFirst({
          include: {
            items: true,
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
            organizationId: context.organizationId,
            storeId: context.storeId
          }
        });

        if (!sale) {
          throw new SaleReturnError("Sale not found.");
        }

        // Days compared as days, as the report reads them, whatever timezone saved the sale.
        if (data.returnDate < saleDayOf(sale.saleDate)) {
          throw new SaleReturnError("A return cannot be dated before the sale it comes from.");
        }

        const facts = toSaleReturnFacts(sale);
        const pricing = priceSaleReturn(facts, data.items);

        if (!pricing.ok) {
          throw new SaleReturnError(pricing.error);
        }

        const refund = checkSaleRefund(pricing, {
          amountCents: refundCents,
          method: data.refundMethod
        });

        if (!refund.ok) {
          throw new SaleReturnError(refund.error);
        }

        const itemsById = new Map(sale.items.map((item) => [item.id, item]));
        const returnNumber = await nextSaleReturnNumber(tx, context.storeId);
        const created = await tx.saleReturn.create({
          data: {
            creditAmount: centsToMoney(pricing.creditCents),
            customerId: sale.customerId,
            discountAmount: centsToMoney(pricing.discountCents),
            dueReduction: centsToMoney(pricing.dueReductionCents),
            goodsAmount: centsToMoney(pricing.goodsCents),
            items: {
              create: pricing.lines.map((line) => {
                const item = itemsById.get(line.saleItemId);

                if (!item) {
                  throw new SaleReturnError("One of the chosen items is not part of this sale.");
                }

                return {
                  productId: item.productId,
                  productName: item.productName,
                  quantity: line.quantity,
                  restock: line.restock,
                  saleItemId: item.id,
                  sku: item.sku,
                  total: centsToMoney(line.totalCents),
                  unitPrice: item.unitPrice,
                  variantId: item.variantId
                };
              })
            },
            note: data.note ?? null,
            organizationId: context.organizationId,
            reason: data.reason,
            recordedByUserId: context.userId ?? null,
            refundAmount: centsToMoney(refundCents),
            refundMethod: refund.method,
            refundReference: refundCents > 0 ? (data.refundReference ?? null) : null,
            returnDate,
            returnNumber,
            saleId: sale.id,
            status: "COMPLETED",
            storeId: context.storeId,
            taxAmount: centsToMoney(pricing.taxCents)
          },
          include: {
            items: true
          }
        });

        for (const line of created.items) {
          if (line.restock) {
            await putBackOnShelf(tx, context, line, {
              reason: `${returnNumber} returned from ${sale.saleNumber}`,
              sourceId: created.id
            });
          }
        }

        const dueCents = Math.max(0, facts.dueCents - pricing.dueReductionCents);

        await tx.sale.update({
          data: {
            ...(pricing.dueReductionCents > 0
              ? {
                  dueAmount: centsToMoney(dueCents),
                  paymentStatus: salePaymentStatusFor(moneyToCents(sale.paidAmount) ?? 0, dueCents)
                }
              : {}),
            // Every unit is back: the sale is a return now, in the list, the
            // report and on its receipt, exactly as a whole return always read.
            ...(pricing.fullyReturned ? { status: "RETURNED" as const } : {})
          },
          where: {
            id: sale.id
          }
        });

        // Points come off with the goods, in the same transaction.
        await reconcileSaleLoyalty(tx, context.storeId, sale.id, loyalty);

        return { id: created.id, returnNumber, saleId: sale.id };
      });
    } catch (error) {
      // Two returns numbered at the same moment in one store: the second takes the next number.
      if (attempt < 3 && isUniqueConstraintError(error, "returnNumber")) {
        continue;
      }

      throw error;
    }
  }
}

/**
 * Undoes a return: the restocked units come back off the shelf, the balance it
 * cleared is owed again, the sale is completed again if the return had made it
 * a returned one, and the points follow. The return itself stays, marked
 * cancelled, because a refund that was handed over is a record and not a
 * mistake to erase.
 *
 * Refused when units it put back have been sold since: taking them off the
 * shelf again would leave stock below zero, and the return was real for them.
 */
export async function cancelSaleReturn(context: SaleReturnContext, returnId: string) {
  const loyalty = await prepareSaleLoyalty(context.storeId);
  await ensureProductVariantSchema();

  return prisma.$transaction(async (tx) => {
    const target = await tx.saleReturn.findFirst({
      select: {
        saleId: true
      },
      where: {
        id: returnId,
        organizationId: context.organizationId,
        storeId: context.storeId
      }
    });

    if (!target) {
      throw new SaleReturnError("Return not found.");
    }

    // The sale's lock first, as recording a return takes it: one at a time.
    if (!(await lockSale(tx, context, target.saleId))) {
      throw new SaleReturnError("The sale this return belongs to was not found.");
    }

    const saleReturn = await tx.saleReturn.findFirst({
      include: {
        items: true,
        sale: {
          select: {
            dueAmount: true,
            id: true,
            paidAmount: true,
            status: true
          }
        }
      },
      where: {
        id: returnId,
        organizationId: context.organizationId,
        storeId: context.storeId
      }
    });

    if (!saleReturn) {
      throw new SaleReturnError("Return not found.");
    }

    if (saleReturn.status === "CANCELLED") {
      throw new SaleReturnError("This return is already cancelled.");
    }

    for (const line of saleReturn.items) {
      if (line.restock) {
        await takeBackOffShelf(tx, context, line, {
          reason: `${saleReturn.returnNumber} cancelled`,
          sourceId: saleReturn.id
        });
      }
    }

    const dueReductionCents = moneyToCents(saleReturn.dueReduction) ?? 0;
    const dueCents = (moneyToCents(saleReturn.sale.dueAmount) ?? 0) + dueReductionCents;

    await tx.saleReturn.update({
      data: {
        cancelledAt: new Date(),
        cancelledByUserId: context.userId ?? null,
        status: "CANCELLED"
      },
      where: {
        id: saleReturn.id
      }
    });

    await tx.sale.update({
      data: {
        ...(dueReductionCents > 0
          ? {
              dueAmount: centsToMoney(dueCents),
              paymentStatus: salePaymentStatusFor(
                moneyToCents(saleReturn.sale.paidAmount) ?? 0,
                dueCents
              )
            }
          : {}),
        // A sale with live returns can only be RETURNED because they emptied
        // it, and without this one they no longer do.
        ...(saleReturn.sale.status === "RETURNED" ? { status: "COMPLETED" as const } : {})
      },
      where: {
        id: saleReturn.sale.id
      }
    });

    await reconcileSaleLoyalty(tx, context.storeId, saleReturn.sale.id, loyalty);

    return { saleId: saleReturn.sale.id };
  });
}

/** The sale's row lock, taken by touching it — the same lock its edits, voids and points take. */
async function lockSale(tx: TransactionClient, scope: SaleReturnScope, saleId: string) {
  const locked = await tx.sale.updateMany({
    data: {
      updatedAt: new Date()
    },
    where: {
      id: saleId,
      organizationId: scope.organizationId,
      storeId: scope.storeId
    }
  });

  return locked.count === 1;
}

/**
 * SR-000001 onwards, per store. Read inside the transaction; two returns
 * numbered at the same moment collide on the unique index and the second is
 * retried by `createSaleReturn`.
 */
async function nextSaleReturnNumber(tx: TransactionClient, storeId: string) {
  const count = await tx.saleReturn.count({ where: { storeId } });

  for (let offset = 1; offset < 20; offset += 1) {
    const returnNumber = saleReturnNumber(count + offset);
    const taken = await tx.saleReturn.findFirst({
      select: { id: true },
      where: { returnNumber, storeId }
    });

    if (!taken) {
      return returnNumber;
    }
  }

  return `SR-${Date.now()}`;
}

/**
 * Puts returned units back where the sale took them from: the option's own
 * stock for a line sold by option, the product's otherwise. An increment in
 * one statement, so an order placed meanwhile keeps the units it took. A
 * product or option deleted since has no shelf to go back to, and is skipped
 * rather than refusing the return.
 */
async function putBackOnShelf(
  tx: TransactionClient,
  context: SaleReturnContext,
  line: ShelfLine,
  source: { reason: string; sourceId: string }
) {
  if (!line.productId || line.quantity <= 0) return;

  if (line.variantId) {
    const variant = await getProductVariantStock(
      tx,
      context.storeId,
      line.productId,
      line.variantId
    );

    if (!variant) return;

    await adjustProductVariantStock(
      tx,
      context.storeId,
      line.productId,
      line.variantId,
      line.quantity
    );
    await recordMovement(tx, context, line.productId, {
      change: line.quantity,
      newQuantity: variant.stockQuantity + line.quantity,
      notes: `Option ${variant.title} — the quantities are the option's own stock.`,
      previousQuantity: variant.stockQuantity,
      reason: source.reason,
      sourceId: source.sourceId,
      type: "RETURN"
    });
    return;
  }

  const moved = await tx.product.updateMany({
    data: {
      stockQuantity: {
        increment: line.quantity
      }
    },
    where: {
      id: line.productId,
      storeId: context.storeId
    }
  });

  if (moved.count !== 1) return;

  const newQuantity = await productStock(tx, context.storeId, line.productId);

  await recordMovement(tx, context, line.productId, {
    change: line.quantity,
    newQuantity,
    notes: null,
    previousQuantity: newQuantity - line.quantity,
    reason: source.reason,
    sourceId: source.sourceId,
    type: "RETURN"
  });
}

/**
 * The reverse of `putBackOnShelf`, guarded the way a sale's own decrement is:
 * the floor is checked in the statement, so units sold since the return are
 * counted rather than written over. An option set to keep selling past zero
 * may go under, as it may when sold.
 */
async function takeBackOffShelf(
  tx: TransactionClient,
  context: SaleReturnContext,
  line: ShelfLine,
  source: { reason: string; sourceId: string }
) {
  if (!line.productId || line.quantity <= 0) return;

  if (line.variantId) {
    const variant = await getProductVariantStock(
      tx,
      context.storeId,
      line.productId,
      line.variantId
    );

    if (!variant) return;

    if (
      (await adjustProductVariantStock(
        tx,
        context.storeId,
        line.productId,
        line.variantId,
        -line.quantity
      )) !== 1
    ) {
      throw notEnoughToCancel(line, variant.stockQuantity);
    }

    await recordMovement(tx, context, line.productId, {
      change: -line.quantity,
      newQuantity: variant.stockQuantity - line.quantity,
      notes: `Option ${variant.title} — the quantities are the option's own stock.`,
      previousQuantity: variant.stockQuantity,
      reason: source.reason,
      sourceId: source.sourceId,
      type: "STOCK_OUT"
    });
    return;
  }

  const taken = await tx.product.updateMany({
    data: {
      stockQuantity: {
        decrement: line.quantity
      }
    },
    where: {
      id: line.productId,
      stockQuantity: {
        gte: line.quantity
      },
      storeId: context.storeId
    }
  });

  if (taken.count !== 1) {
    const product = await tx.product.findFirst({
      select: { stockQuantity: true },
      where: { id: line.productId, storeId: context.storeId }
    });

    if (!product) return;

    throw notEnoughToCancel(line, product.stockQuantity);
  }

  const newQuantity = await productStock(tx, context.storeId, line.productId);

  await recordMovement(tx, context, line.productId, {
    change: -line.quantity,
    newQuantity,
    notes: null,
    previousQuantity: newQuantity + line.quantity,
    reason: source.reason,
    sourceId: source.sourceId,
    type: "STOCK_OUT"
  });
}

function notEnoughToCancel(line: ShelfLine, inStock: number) {
  return new SaleReturnError(
    `${line.productName} has ${Math.max(0, inStock)} in stock, fewer than the ${line.quantity} this return put back — some have been sold since, so the return cannot be cancelled.`
  );
}

async function recordMovement(
  tx: TransactionClient,
  context: SaleReturnContext,
  productId: string,
  movement: {
    change: number;
    newQuantity: number;
    notes: string | null;
    previousQuantity: number;
    reason: string;
    sourceId: string;
    type: "RETURN" | "STOCK_OUT";
  }
) {
  await tx.stockMovement.create({
    data: {
      createdBy: context.userId ?? null,
      newQuantity: movement.newQuantity,
      notes: movement.notes,
      organizationId: context.organizationId,
      previousQuantity: movement.previousQuantity,
      productId,
      quantityChange: movement.change,
      reason: movement.reason,
      sourceId: movement.sourceId,
      sourceType: "RETURN",
      storeId: context.storeId,
      type: movement.type
    }
  });
}

/** The product's stock as this transaction now sees it, under its own change's row lock. */
async function productStock(tx: TransactionClient, storeId: string, productId: string) {
  const product = await tx.product.findFirst({
    select: { stockQuantity: true },
    where: { id: productId, storeId }
  });

  return product?.stockQuantity ?? 0;
}
