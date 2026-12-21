"use client";

import { Button } from "@dash/ui";
import { Minus, PackageCheck, PackageX, Plus } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { SaleReturnActionState } from "../sale-return.actions";
import {
  centsToMoney,
  priceSaleReturn,
  SALE_REFUND_METHOD_LABELS,
  SALE_REFUND_METHODS,
  SALE_RETURN_REASON_LABELS,
  SALE_RETURN_REASONS,
  SALE_RETURN_UNSELLABLE_REASONS,
  type SaleRefundMethod,
  type SaleReturnFacts,
  type SaleReturnReason
} from "../sale-return";
import { formatSaleMoney } from "../sale-scan";

export type SaleReturnFormLine = {
  id: string;
  productName: string;
  quantity: number;
  /** Units still open for a return. */
  returnable: number;
  /** Units live returns already took back. */
  returned: number;
  sku: string | null;
  total: string;
  unitPrice: string;
};

type SaleReturnFormProps = {
  action: (state: SaleReturnActionState, formData: FormData) => Promise<SaleReturnActionState>;
  cancelHref: string;
  currency: string;
  defaultRefundMethod: SaleRefundMethod;
  facts: SaleReturnFacts;
  lines: SaleReturnFormLine[];
  /** The sale's own day: a return cannot be dated before it. */
  saleDay: string;
  /** Today in the store's timezone, the default return date. */
  today: string;
};

const initialState: SaleReturnActionState = { status: "idle" };

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";
const INPUT =
  "h-10 w-full rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10";
const LABEL = "mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[#777985]";

/**
 * Takes items back from one sale. Every figure on it is `priceSaleReturn` over
 * the sale as the server stored it — the same function the server records
 * with — so what the cashier reads here is what the return will say. The
 * server prices it again under the sale's lock regardless; nothing typed here
 * but the refund is trusted.
 */
export function SaleReturnForm({
  action,
  cancelHref,
  currency,
  defaultRefundMethod,
  facts,
  lines,
  saleDay,
  today
}: SaleReturnFormProps) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const { openUpgrade } = useUpgradePrompt();
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    // A sale of one line with one unit left is a return of that unit.
    const only = lines.length === 1 ? lines[0] : undefined;

    return only?.returnable === 1 ? { [only.id]: 1 } : {};
  });
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState<SaleReturnReason | "">("");
  const [refundMethod, setRefundMethod] = useState<SaleRefundMethod>(defaultRefundMethod);
  // Follows what is refundable until the cashier types an amount of their own.
  const [refundTyped, setRefundTyped] = useState<string | null>(null);

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  const unsellable = reason !== "" && SALE_RETURN_UNSELLABLE_REASONS.includes(reason);
  const restocks = (lineId: string) => restock[lineId] ?? !unsellable;
  const request = lines
    .map((line) => ({
      quantity: quantities[line.id] ?? 0,
      restock: restocks(line.id),
      saleItemId: line.id
    }))
    .filter((line) => line.quantity > 0);
  const pricing = request.length ? priceSaleReturn(facts, request) : null;
  const priced = pricing?.ok ? pricing : null;
  const refundableCents = priced?.refundableCents ?? 0;
  const refundAmount = refundTyped ?? centsToMoney(refundableCents);
  const refundCents = Math.round(Number(refundAmount || 0) * 100);
  const refundOver = refundCents > refundableCents;
  const keptCents = priced ? Math.max(0, refundableCents - refundCents) : 0;
  const money = (cents: number) => formatSaleMoney(cents / 100, currency);
  const lineValue = new Map(priced?.lines.map((line) => [line.saleItemId, line.totalCents]) ?? []);
  const anyReturnable = lines.some((line) => line.returnable > 0);

  function setQuantity(lineId: string, next: number, max: number) {
    setQuantities((current) => ({
      ...current,
      [lineId]: Math.min(Math.max(0, Math.floor(next) || 0), max)
    }));
    setRefundTyped(null);
  }

  function returnEverything() {
    setQuantities(Object.fromEntries(lines.map((line) => [line.id, line.returnable])));
    setRefundTyped(null);
  }

  function clearAll() {
    setQuantities({});
    setRefundTyped(null);
  }

  return (
    <form action={formAction} className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <input name="items" type="hidden" value={JSON.stringify(request)} />
      <input name="refundMethod" type="hidden" value={refundCents > 0 ? refundMethod : "NONE"} />

      <div className="grid content-start gap-4">
        <section className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="m-0 text-base font-semibold text-[#20212a]">Items coming back</h2>
              <p className="mt-1 text-xs text-[#777985]">
                Choose how many of each line the customer brought back, and whether they can be sold
                again.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                className="h-9 rounded-lg border border-[#ddd6fe] bg-white px-3 text-xs font-semibold text-[#6d3cf5] disabled:opacity-50"
                disabled={!anyReturnable}
                onClick={returnEverything}
                type="button"
              >
                Return everything
              </button>
              <button
                className="h-9 rounded-lg border border-[#e5e3f1] bg-white px-3 text-xs font-semibold text-[#565762]"
                onClick={clearAll}
                type="button"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead className="bg-[#f7f7fa] text-[#565762]">
                <tr>
                  <th className="rounded-l-lg p-3">Product</th>
                  <th className="p-3">Sold</th>
                  <th className="p-3">Unit price</th>
                  <th className="p-3">Return</th>
                  <th className="p-3">Back to stock</th>
                  <th className="rounded-r-lg p-3 text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const quantity = quantities[line.id] ?? 0;
                  const value = lineValue.get(line.id);

                  return (
                    <tr className="border-b border-[#efeff5]" key={line.id}>
                      <td className="p-3">
                        <strong className="block text-[#20212a]">{line.productName}</strong>
                        <span className="mt-0.5 block text-[#85869a]">
                          {line.sku ? `SKU ${line.sku}` : "No SKU"}
                          {line.returned > 0 ? ` · ${line.returned} already returned` : ""}
                        </span>
                      </td>
                      <td className="p-3">{line.quantity}</td>
                      <td className="p-3">{formatSaleMoney(Number(line.unitPrice), currency)}</td>
                      <td className="p-3">
                        {line.returnable > 0 ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              aria-label={`One fewer ${line.productName}`}
                              className="grid h-8 w-8 place-items-center rounded-lg border border-[#e5e3f1] text-[#565762] disabled:opacity-40"
                              disabled={quantity <= 0}
                              onClick={() => setQuantity(line.id, quantity - 1, line.returnable)}
                              type="button"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <input
                              aria-label={`Units of ${line.productName} to return`}
                              className="h-8 w-14 rounded-lg border border-[#e5e3f1] text-center text-sm outline-none focus:border-[#8b5cf6]"
                              inputMode="numeric"
                              max={line.returnable}
                              min={0}
                              onChange={(event) =>
                                setQuantity(line.id, Number(event.target.value), line.returnable)
                              }
                              type="number"
                              value={quantity}
                            />
                            <button
                              aria-label={`One more ${line.productName}`}
                              className="grid h-8 w-8 place-items-center rounded-lg border border-[#e5e3f1] text-[#565762] disabled:opacity-40"
                              disabled={quantity >= line.returnable}
                              onClick={() => setQuantity(line.id, quantity + 1, line.returnable)}
                              type="button"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <span className="ml-1 text-[11px] text-[#85869a]">
                              of {line.returnable}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#85869a]">
                            All returned
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        {line.returnable > 0 ? (
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-[#565762]">
                            <input
                              checked={restocks(line.id)}
                              className="h-4 w-4 accent-[#7c3aed]"
                              disabled={quantity <= 0}
                              onChange={(event) =>
                                setRestock((current) => ({
                                  ...current,
                                  [line.id]: event.target.checked
                                }))
                              }
                              type="checkbox"
                            />
                            {restocks(line.id) ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <PackageCheck className="h-3.5 w-3.5" /> Restock
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-700">
                                <PackageX className="h-3.5 w-3.5" /> Keep out
                              </span>
                            )}
                          </label>
                        ) : null}
                      </td>
                      <td className="p-3 text-right font-semibold">
                        {value === undefined ? "-" : money(value)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {state.fieldErrors?.items ? (
            <p className="form-error mt-3">{state.fieldErrors.items}</p>
          ) : null}
        </section>

        <section className={CARD}>
          <h2 className="m-0 text-base font-semibold text-[#20212a]">Why it came back</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
            <div>
              <label className={LABEL} htmlFor="sale-return-reason">
                Reason
              </label>
              <select
                className={INPUT}
                id="sale-return-reason"
                name="reason"
                onChange={(event) => setReason(event.target.value as SaleReturnReason | "")}
                required
                value={reason}
              >
                <option disabled value="">
                  Choose a reason
                </option>
                {SALE_RETURN_REASONS.map((value) => (
                  <option key={value} value={value}>
                    {SALE_RETURN_REASON_LABELS[value]}
                  </option>
                ))}
              </select>
              {state.fieldErrors?.reason ? (
                <p className="mt-1 text-[11px] text-rose-700">{state.fieldErrors.reason}</p>
              ) : null}
            </div>
            <div>
              <label className={LABEL} htmlFor="sale-return-note">
                Note (internal)
              </label>
              <textarea
                className="min-h-20 w-full rounded-lg border border-[#e5e3f1] bg-white px-3 py-2 text-sm outline-none focus:border-[#8b5cf6]"
                id="sale-return-note"
                maxLength={1000}
                name="note"
                placeholder="What was wrong, who brought it back…"
              />
            </div>
          </div>
          <p className="mb-0 mt-3 text-[11px] leading-5 text-[#686a76]">
            {unsellable
              ? "Damaged and defective items are kept out of stock — tick a line to put it back anyway."
              : "Ticked lines go back into stock the moment the return is recorded."}
          </p>
        </section>
      </div>

      <aside className="grid content-start gap-4">
        <section className={CARD}>
          <h2 className="m-0 text-base font-semibold text-[#20212a]">Refund</h2>
          <dl className="mt-4 grid gap-2 text-sm">
            <Row
              label={`Goods returned${priced ? ` · ${priced.units} ${priced.units === 1 ? "unit" : "units"}` : ""}`}
              value={money(priced?.goodsCents ?? 0)}
            />
            {priced && priced.discountCents > 0 ? (
              <Row
                label="Less their share of the sale discount"
                value={`− ${money(priced.discountCents)}`}
              />
            ) : null}
            {priced && priced.taxCents > 0 ? (
              <Row label="Plus their share of the tax" value={`+ ${money(priced.taxCents)}`} />
            ) : null}
            <Row label="Worth to the customer" strong value={money(priced?.creditCents ?? 0)} />
            {priced && priced.dueReductionCents > 0 ? (
              <Row
                label="Taken off what they still owe"
                tone="due"
                value={`− ${money(priced.dueReductionCents)}`}
              />
            ) : null}
            <Row label="Can be refunded" strong value={money(refundableCents)} />
          </dl>
          {pricing && !pricing.ok ? <p className="form-error mt-3">{pricing.error}</p> : null}

          <div className="mt-4 grid gap-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  className="text-[11px] font-semibold uppercase tracking-wide text-[#777985]"
                  htmlFor="sale-return-refund"
                >
                  Refund paid now
                </label>
                {refundTyped !== null ? (
                  <button
                    className="text-[11px] font-semibold text-[#6d3cf5]"
                    onClick={() => setRefundTyped(null)}
                    type="button"
                  >
                    Full refund
                  </button>
                ) : null}
              </div>
              <input
                className={INPUT}
                disabled={refundableCents <= 0}
                id="sale-return-refund"
                max={centsToMoney(refundableCents)}
                min={0}
                name="refundAmount"
                onChange={(event) => setRefundTyped(event.target.value)}
                step="0.01"
                type="number"
                value={refundAmount}
              />
              {refundOver ? (
                <p className="mt-1 text-[11px] text-rose-700">
                  At most {money(refundableCents)} can be refunded on this return.
                </p>
              ) : keptCents > 0 ? (
                <p className="mt-1 text-[11px] text-[#686a76]">
                  {money(keptCents)} of the refundable amount is kept by the shop.
                </p>
              ) : null}
            </div>
            {refundCents > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                <div>
                  <label className={LABEL} htmlFor="sale-return-method">
                    Paid back by
                  </label>
                  <select
                    className={INPUT}
                    id="sale-return-method"
                    onChange={(event) => setRefundMethod(event.target.value as SaleRefundMethod)}
                    value={refundMethod}
                  >
                    {SALE_REFUND_METHODS.map((method) => (
                      <option key={method} value={method}>
                        {SALE_REFUND_METHOD_LABELS[method]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL} htmlFor="sale-return-reference">
                    Transaction ID (optional)
                  </label>
                  <input
                    className={INPUT}
                    id="sale-return-reference"
                    maxLength={120}
                    name="refundReference"
                    placeholder={
                      refundMethod === "CASH" ? "Not needed for cash" : "e.g. bKash TrxID"
                    }
                  />
                </div>
              </div>
            ) : null}
            <div>
              <label className={LABEL} htmlFor="sale-return-date">
                Return date
              </label>
              <input
                className={INPUT}
                defaultValue={today}
                id="sale-return-date"
                max={today}
                min={saleDay}
                name="returnDate"
                required
                type="date"
              />
            </div>
          </div>

          {state.status === "error" && state.message && !state.lockedFeature ? (
            <p className="form-error mt-4">{state.message}</p>
          ) : null}

          <Button
            className="primary action-button mt-4 w-full"
            disabled={isPending || !priced || refundOver || reason === ""}
            type="submit"
          >
            {isPending
              ? "Recording..."
              : priced
                ? `Record return · ${money(refundCents)} back`
                : "Record return"}
          </Button>
          <Link className="mt-3 block text-center text-xs font-semibold" href={cancelHref}>
            Cancel
          </Link>
        </section>
      </aside>
    </form>
  );
}

function Row({
  label,
  strong,
  tone,
  value
}: {
  label: string;
  strong?: boolean;
  tone?: "due";
  value: string;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-[#efedf7] pt-2 font-semibold text-[#20212a]" : "text-[#565762]"}`}
    >
      <dt className={tone === "due" ? "text-[#b45309]" : ""}>{label}</dt>
      <dd className={`m-0 whitespace-nowrap ${tone === "due" ? "text-[#b45309]" : ""}`}>{value}</dd>
    </div>
  );
}
