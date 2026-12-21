import { z } from "zod";
import { SALE_REFUND_METHODS, SALE_RETURN_REASONS } from "./sale-return";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);

/**
 * One sale line coming back. It names the sale line, never a product: the
 * price is read off that line on the server, so nothing about money is taken
 * from the browser except the refund the seller typed.
 */
export const saleReturnLineSchema = z.object({
  quantity: z.coerce
    .number()
    .int("Quantity must be a whole number.")
    .min(0, "Quantity cannot be negative.")
    .max(9999, "Quantity is too large."),
  restock: z.boolean().default(true),
  saleItemId: z.string().trim().min(1, "Choose an item from the sale.")
});

export const createSaleReturnSchema = z.object({
  items: z
    .array(saleReturnLineSchema)
    .max(200, "A return can hold at most 200 lines.")
    .refine((items) => items.some((item) => item.quantity > 0), {
      message: "Choose at least one item to return."
    }),
  note: optionalText(1000),
  reason: z.enum(SALE_RETURN_REASONS, { message: "Choose why the items came back." }),
  /** Blank means nothing was handed back. */
  refundAmount: z
    .union([z.string(), z.number()])
    .transform((value) => String(value).trim() || "0")
    .refine((value) => /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 99999999, {
      message: "Use a valid amount with up to 2 decimal places."
    }),
  refundMethod: z.enum([...SALE_REFUND_METHODS, "NONE"]).default("NONE"),
  refundReference: optionalText(120),
  returnDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day the items came back.")
});

/** A payment taken on a sale whose items and amounts are locked by its returns. */
export const recordSalePaymentSchema = z.object({
  amount: z
    .union([z.string(), z.number()])
    .transform((value) => String(value).trim())
    .refine((value) => /^\d+(\.\d{1,2})?$/.test(value) && Number(value) > 0, {
      message: "Enter the amount received."
    })
});

export type CreateSaleReturnInput = z.input<typeof createSaleReturnSchema>;
export type RecordSalePaymentInput = z.input<typeof recordSalePaymentSchema>;
