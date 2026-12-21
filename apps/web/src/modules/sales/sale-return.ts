/*
 * Sales returns: a counter sale's goods coming back, priced from the sale as
 * it was stored and nothing else.
 *
 * Pure — no database, no server import — so the return form can preview the
 * exact figures the server will record, and `npm run verify:sale-returns` can
 * drive every rule without a database. Money is whole cents throughout.
 *
 * What a returned unit is worth is decided by three rules, each applied to the
 * running total of every live return on the sale rather than to one return in
 * isolation, so that returning a sale's goods in several visits adds up to the
 * cent to returning them in one:
 *
 * - A line gives back its line total (after the line's own discount) shared
 *   evenly over its units, rounded down; the unit that completes a line gives
 *   back whatever of the line total is left, so a fully returned line is worth
 *   exactly its total.
 * - The sale-level discount is taken back off in proportion to the goods
 *   returned, rounded up; its tax is given back in proportion, rounded down.
 *   Rounding therefore never credits more than the customer paid, and a fully
 *   returned sale credits exactly `total - shipping`.
 * - Shipping is never credited: the delivery happened.
 *
 * The credit is applied first to whatever the customer still owes on the sale,
 * and only the rest can be handed back. Refunds can therefore never exceed what
 * was actually paid, and a customer on credit who brings goods back owes less
 * rather than being paid cash for goods they never paid for.
 */

export const SALE_RETURNS_PATH = "/dashboard/sales/returns";

export const SALE_RETURN_REASONS = [
  "DAMAGED",
  "DEFECTIVE",
  "WRONG_ITEM",
  "SIZE_ISSUE",
  "NOT_AS_DESCRIBED",
  "CHANGED_MIND",
  "OTHER"
] as const;

export type SaleReturnReason = (typeof SALE_RETURN_REASONS)[number];

export const SALE_RETURN_REASON_LABELS: Record<SaleReturnReason, string> = {
  CHANGED_MIND: "Changed mind",
  DAMAGED: "Damaged",
  DEFECTIVE: "Defective",
  NOT_AS_DESCRIBED: "Not as described",
  OTHER: "Other",
  SIZE_ISSUE: "Size or fit",
  WRONG_ITEM: "Wrong item"
};

/** Damaged and defective goods are not fit to sell again, so the form unticks restocking for them. */
export const SALE_RETURN_UNSELLABLE_REASONS: readonly SaleReturnReason[] = ["DAMAGED", "DEFECTIVE"];

/** How money goes back at the counter. Cash on delivery is how a sale is paid, never how a refund is. */
export const SALE_REFUND_METHODS = ["CASH", "BKASH", "NAGAD", "CARD", "BANK", "OTHER"] as const;

export type SaleRefundMethod = (typeof SALE_REFUND_METHODS)[number];

/** `NONE` is stored when nothing was handed back. */
export const SALE_REFUND_METHOD_LABELS: Record<SaleRefundMethod | "NONE", string> = {
  BANK: "Bank",
  BKASH: "bKash",
  CARD: "Card",
  CASH: "Cash",
  NAGAD: "Nagad",
  NONE: "No refund",
  OTHER: "Other"
};

export type SaleReturnStatus = "CANCELLED" | "COMPLETED";

/** A refusal said to the seller as it is: nothing in its message is internal. */
export class SaleReturnError extends Error {
  override name = "SaleReturnError";
}

export const SALE_LOCKED_BY_RETURNS_MESSAGE =
  "This sale has returns recorded, so its items, amounts and status are locked — that is what keeps the returned stock and refunds right. Cancel its returns first to change it.";

/** The sale statuses a return can be recorded against. Drafts never moved stock or money, and voids and returns already gave them back. */
export const RETURNABLE_SALE_STATUS = "COMPLETED";

export function saleReturnHref(returnId: string) {
  return `${SALE_RETURNS_PATH}/${returnId}`;
}

export function newSaleReturnHref(saleId?: string) {
  return saleId
    ? `${SALE_RETURNS_PATH}/new?saleId=${encodeURIComponent(saleId)}`
    : `${SALE_RETURNS_PATH}/new`;
}

export function saleRefundMethodLabel(method: string) {
  return SALE_REFUND_METHOD_LABELS[method as SaleRefundMethod | "NONE"] ?? method;
}

export function saleReturnReasonLabel(reason: string) {
  return SALE_RETURN_REASON_LABELS[reason as SaleReturnReason] ?? reason;
}

/**
 * The method a refund defaults to: the way the sale was paid, when money can
 * go back that way, and cash otherwise.
 */
export function defaultRefundMethod(salePaymentMethod: string): SaleRefundMethod {
  return (SALE_REFUND_METHODS as readonly string[]).includes(salePaymentMethod)
    ? (salePaymentMethod as SaleRefundMethod)
    : "CASH";
}

/* -------------------------------------------------------------------------- */
/* The facts a return is priced from                                          */
/* -------------------------------------------------------------------------- */

export type SaleReturnFactsLine = {
  id: string;
  productName: string;
  quantity: number;
  totalCents: number;
};

/** One live return of the sale, as stored. Cancelled returns are not facts: they gave everything back. */
export type SaleReturnFactsReturn = {
  discountCents: number;
  goodsCents: number;
  lines: ReadonlyArray<{ quantity: number; saleItemId: string | null; totalCents: number }>;
  taxCents: number;
};

export type SaleReturnFacts = {
  discountCents: number;
  dueCents: number;
  items: readonly SaleReturnFactsLine[];
  liveReturns: readonly SaleReturnFactsReturn[];
  status: string;
  /** The sum of the line totals — the base the sale discount and tax were worked on. */
  subtotalCents: number;
  taxCents: number;
};

export type SaleReturnLineRequest = {
  quantity: number;
  restock: boolean;
  saleItemId: string;
};

export type PricedSaleReturnLine = {
  quantity: number;
  restock: boolean;
  saleItemId: string;
  /** These units' share of the line total. */
  totalCents: number;
};

export type PricedSaleReturn = {
  /** Goods less their discount share plus their tax share. */
  creditCents: number;
  discountCents: number;
  /** The part of the credit that clears what the customer still owed. */
  dueReductionCents: number;
  /** True when, with this return, every unit of every line has come back. */
  fullyReturned: boolean;
  goodsCents: number;
  lines: PricedSaleReturnLine[];
  /** The most that may be handed back: the credit the balance did not absorb. */
  refundableCents: number;
  taxCents: number;
  units: number;
};

export type SaleReturnPricing = { error: string; ok: false } | ({ ok: true } & PricedSaleReturn);

type Money = { toString(): string };

/** A sale as the database stores it, with its **live** returns only. */
export type SaleReturnSaleRecord = {
  discount: Money;
  dueAmount: Money;
  items: ReadonlyArray<{ id: string; productName: string; quantity: number; total: Money }>;
  returns: ReadonlyArray<{
    discountAmount: Money;
    goodsAmount: Money;
    items: ReadonlyArray<{ quantity: number; saleItemId: string | null; total: Money }>;
    taxAmount: Money;
  }>;
  status: string;
  subtotal: Money;
  tax: Money;
};

/** The stored sale in cents. An amount that does not read as money counts as zero. */
export function toSaleReturnFacts(sale: SaleReturnSaleRecord): SaleReturnFacts {
  return {
    discountCents: cents(sale.discount),
    dueCents: cents(sale.dueAmount),
    items: sale.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      quantity: item.quantity,
      totalCents: cents(item.total)
    })),
    liveReturns: sale.returns.map((saleReturn) => ({
      discountCents: cents(saleReturn.discountAmount),
      goodsCents: cents(saleReturn.goodsAmount),
      lines: saleReturn.items.map((line) => ({
        quantity: line.quantity,
        saleItemId: line.saleItemId,
        totalCents: cents(line.total)
      })),
      taxCents: cents(saleReturn.taxAmount)
    })),
    status: sale.status,
    subtotalCents: cents(sale.subtotal),
    taxCents: cents(sale.tax)
  };
}

/** Just the units each live return took back, which is all the quantity rules read. */
export type ReturnedUnits = ReadonlyArray<{
  lines: ReadonlyArray<{ quantity: number; saleItemId: string | null }>;
}>;

type ReturnableUnitsFacts = {
  items: ReadonlyArray<{ id: string; quantity: number }>;
  liveReturns: ReturnedUnits;
};

/** Units of each sale line already brought back by live returns, keyed by sale line. */
export function returnedQuantities(liveReturns: ReturnedUnits) {
  const returned = new Map<string, number>();

  for (const saleReturn of liveReturns) {
    for (const line of saleReturn.lines) {
      if (!line.saleItemId) continue;

      returned.set(line.saleItemId, (returned.get(line.saleItemId) ?? 0) + line.quantity);
    }
  }

  return returned;
}

/** Units of each sale line that can still come back. Never below zero. */
export function returnableQuantities(facts: ReturnableUnitsFacts) {
  const returned = returnedQuantities(facts.liveReturns);

  return new Map(
    facts.items.map((item) => [item.id, Math.max(0, item.quantity - (returned.get(item.id) ?? 0))])
  );
}

/** Whether any unit of the sale can still be returned. */
export function hasReturnableUnits(facts: ReturnableUnitsFacts) {
  for (const remaining of returnableQuantities(facts).values()) {
    if (remaining > 0) return true;
  }

  return false;
}

/**
 * Two rows naming one sale line are one line for the sum of their units; it is
 * restocked only if every row said so — a doubt about putting goods back on the
 * shelf resolves towards not doing it. Rows for zero units are dropped.
 */
export function mergeSaleReturnLines(lines: readonly SaleReturnLineRequest[]) {
  const merged = new Map<string, SaleReturnLineRequest>();

  for (const line of lines) {
    if (line.quantity <= 0) continue;

    const existing = merged.get(line.saleItemId);

    if (existing) {
      existing.quantity += line.quantity;
      existing.restock = existing.restock && line.restock;
    } else {
      merged.set(line.saleItemId, { ...line });
    }
  }

  return [...merged.values()];
}

/**
 * Prices a return against the sale as stored, or says why it cannot be made.
 * The server records exactly this; the form shows exactly this.
 */
export function priceSaleReturn(
  facts: SaleReturnFacts,
  request: readonly SaleReturnLineRequest[]
): SaleReturnPricing {
  if (facts.status !== RETURNABLE_SALE_STATUS) {
    return {
      error:
        facts.status === "RETURNED"
          ? "Everything on this sale has already been returned."
          : "Only a completed sale can have items returned.",
      ok: false
    };
  }

  const lines = mergeSaleReturnLines(request);

  if (lines.length === 0) {
    return { error: "Choose at least one item to return.", ok: false };
  }

  const itemsById = new Map(facts.items.map((item) => [item.id, item]));
  const returnedBefore = returnedQuantities(facts.liveReturns);
  const valueBefore = returnedLineValues(facts.liveReturns);
  const priced: PricedSaleReturnLine[] = [];
  let goodsCents = 0;
  let units = 0;

  for (const line of lines) {
    const item = itemsById.get(line.saleItemId);

    if (!item) {
      return { error: "One of the chosen items is not part of this sale.", ok: false };
    }

    const before = returnedBefore.get(item.id) ?? 0;
    const remaining = Math.max(0, item.quantity - before);

    if (!Number.isInteger(line.quantity) || line.quantity > remaining) {
      return {
        error:
          remaining > 0
            ? `Only ${remaining} of ${item.productName} can still be returned.`
            : `${item.productName} has already been returned in full.`,
        ok: false
      };
    }

    const lineTotal = Math.max(0, item.totalCents);
    const already = valueBefore.get(item.id) ?? 0;
    const value = clamp(
      shareDown(lineTotal, before + line.quantity, item.quantity) - already,
      0,
      Math.max(0, lineTotal - already)
    );

    priced.push({
      quantity: line.quantity,
      restock: line.restock,
      saleItemId: item.id,
      totalCents: value
    });
    goodsCents += value;
    units += line.quantity;
  }

  const prior = facts.liveReturns.reduce(
    (sum, saleReturn) => ({
      discount: sum.discount + saleReturn.discountCents,
      goods: sum.goods + saleReturn.goodsCents,
      tax: sum.tax + saleReturn.taxCents
    }),
    { discount: 0, goods: 0, tax: 0 }
  );
  const subtotal = Math.max(0, facts.subtotalCents);
  const goodsAfter = Math.min(prior.goods + goodsCents, subtotal);
  const saleDiscount = clamp(facts.discountCents, 0, subtotal);
  const saleTax = Math.max(0, facts.taxCents);
  const discountCents = clamp(
    shareUp(saleDiscount, goodsAfter, subtotal) - prior.discount,
    0,
    goodsCents
  );
  const taxCents = Math.max(0, shareDown(saleTax, goodsAfter, subtotal) - prior.tax);
  const creditCents = Math.max(0, goodsCents - discountCents + taxCents);
  const dueReductionCents = Math.min(creditCents, Math.max(0, facts.dueCents));
  const returnedAfter = new Map(returnedBefore);

  for (const line of priced) {
    returnedAfter.set(line.saleItemId, (returnedAfter.get(line.saleItemId) ?? 0) + line.quantity);
  }

  return {
    creditCents,
    discountCents,
    dueReductionCents,
    fullyReturned: facts.items.every((item) => (returnedAfter.get(item.id) ?? 0) >= item.quantity),
    goodsCents,
    lines: priced,
    ok: true,
    refundableCents: creditCents - dueReductionCents,
    taxCents,
    units
  };
}

/**
 * Checks the refund the seller typed against the return's own pricing: no
 * more than the refundable part, and a method named whenever money went back.
 */
export function checkSaleRefund(
  pricing: Pick<PricedSaleReturn, "refundableCents">,
  refund: { amountCents: number; method: SaleRefundMethod | "NONE" }
): { error: string; ok: false } | { method: SaleRefundMethod | "NONE"; ok: true } {
  if (!Number.isSafeInteger(refund.amountCents) || refund.amountCents < 0) {
    return { error: "Enter a refund amount of zero or more.", ok: false };
  }

  if (refund.amountCents > pricing.refundableCents) {
    return {
      error:
        pricing.refundableCents > 0
          ? `At most ${centsToMoney(pricing.refundableCents)} can be refunded on this return.`
          : "Nothing on this return can be refunded: its value comes off what the customer still owes.",
      ok: false
    };
  }

  if (refund.amountCents === 0) {
    return { method: "NONE", ok: true };
  }

  if (refund.method === "NONE") {
    return { error: "Choose how the refund was paid back.", ok: false };
  }

  return { method: refund.method, ok: true };
}

/**
 * The payment status a sale's stored amounts imply — the rule the sale form
 * saves with, restated over what is paid and what is still owed so that a
 * return taking a balance to zero reads as nothing owed.
 */
export function salePaymentStatusFor(paidCents: number, dueCents: number) {
  if (paidCents <= 0) return "UNPAID" as const;
  if (dueCents <= 0) return "PAID" as const;
  return "PARTIAL" as const;
}

/** The goods value, net of the sale discount, that live returns took off the sale — what loyalty no longer earns on. */
export function returnedNetGoodsCents(
  liveReturns: ReadonlyArray<Pick<SaleReturnFactsReturn, "discountCents" | "goodsCents">>
) {
  return liveReturns.reduce(
    (sum, saleReturn) => sum + Math.max(0, saleReturn.goodsCents - saleReturn.discountCents),
    0
  );
}

/* -------------------------------------------------------------------------- */
/* Numbers                                                                    */
/* -------------------------------------------------------------------------- */

const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;

/** A stored or typed amount in whole cents, or null when it is not one. */
export function moneyToCents(value: { toString(): string } | string | number | null | undefined) {
  const text = String(value ?? "").trim();

  if (!MONEY_PATTERN.test(text)) {
    // Decimal columns read back as "12.5" or "0"; anything else is not money.
    const parsed = Number(text);

    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null;
  }

  const [whole = "0", fraction = ""] = text.split(".");

  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function centsToMoney(cents: number) {
  return (cents / 100).toFixed(2);
}

/** The stored next return number after `count` returns: SR-000001, SR-000002, … */
export function saleReturnNumber(sequence: number) {
  return `SR-${String(sequence).padStart(6, "0")}`;
}

function cents(value: Money | null | undefined) {
  return moneyToCents(value) ?? 0;
}

function returnedLineValues(liveReturns: readonly SaleReturnFactsReturn[]) {
  const values = new Map<string, number>();

  for (const saleReturn of liveReturns) {
    for (const line of saleReturn.lines) {
      if (!line.saleItemId) continue;

      values.set(line.saleItemId, (values.get(line.saleItemId) ?? 0) + line.totalCents);
    }
  }

  return values;
}

/** floor(amount × part / whole), exactly, for any size of amount. */
function shareDown(amount: number, part: number, whole: number) {
  if (whole <= 0 || part <= 0 || amount <= 0) return 0;
  if (part >= whole) return amount;

  return Number((BigInt(amount) * BigInt(part)) / BigInt(whole));
}

/** ceil(amount × part / whole), exactly. */
function shareUp(amount: number, part: number, whole: number) {
  if (whole <= 0 || part <= 0 || amount <= 0) return 0;
  if (part >= whole) return amount;

  const numerator = BigInt(amount) * BigInt(part);
  const divisor = BigInt(whole);

  return Number((numerator + divisor - BigInt(1)) / divisor);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
