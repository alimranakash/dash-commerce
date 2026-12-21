import { PackageCheck, PackageX, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { SaleReturnCancel } from "../../../../../modules/sales/components/sale-return-cancel";
import {
  formatBusinessDay,
  formatMoneyValue,
  SaleReturnStatusBadge
} from "../../../../../modules/sales/components/sale-return-parts";
import { receiptTimeZone } from "../../../../../modules/sales/sale-receipt";
import {
  moneyToCents,
  SALE_RETURNS_PATH,
  saleRefundMethodLabel,
  saleReturnReasonLabel
} from "../../../../../modules/sales/sale-return";
import { cancelSaleReturnFormAction } from "../../../../../modules/sales/sale-return.actions";
import {
  getSaleReturnByIdForStore,
  getSaleReturnPeople
} from "../../../../../modules/sales/sale-return.service";
import { requireStore } from "../../../../../modules/stores/queries";

type SaleReturnPageProps = {
  params: Promise<{ returnId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";

export default async function SaleReturnPage({ params, searchParams }: SaleReturnPageProps) {
  const store = await requireStore();
  const { returnId } = await params;
  const query = await searchParams;
  const saleReturn = await getSaleReturnByIdForStore(
    { organizationId: store.organizationId, storeId: store.id },
    returnId
  );

  if (!saleReturn) notFound();

  const people = await getSaleReturnPeople([
    saleReturn.recordedByUserId,
    saleReturn.cancelledByUserId
  ]);
  const money = (value: { toString(): string }) => formatMoneyValue(value, store.currency);
  const cents = (value: { toString(): string }) => moneyToCents(value) ?? 0;
  const live = saleReturn.status === "COMPLETED";
  const units = saleReturn.items.reduce((sum, item) => sum + item.quantity, 0);
  const restockedUnits = saleReturn.items.reduce(
    (sum, item) => sum + (item.restock ? item.quantity : 0),
    0
  );
  const keptCents = Math.max(
    0,
    cents(saleReturn.creditAmount) - cents(saleReturn.dueReduction) - cents(saleReturn.refundAmount)
  );
  const timeZone = receiptTimeZone(store.timezone);
  const moment = (value: Date) =>
    new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      value
    );
  const consequences = [
    restockedUnits
      ? `${restockedUnits} ${restockedUnits === 1 ? "unit comes" : "units come"} back out of stock.`
      : null,
    cents(saleReturn.dueReduction) > 0
      ? `${money(saleReturn.dueReduction)} is owed again on ${saleReturn.sale.saleNumber}.`
      : null,
    cents(saleReturn.refundAmount) > 0
      ? `The ${money(saleReturn.refundAmount)} refund stops counting as paid back — collect it from the customer if it was handed over.`
      : null,
    saleReturn.sale.status === "RETURNED"
      ? `${saleReturn.sale.saleNumber} becomes a completed sale again.`
      : null
  ].filter((line): line is string => Boolean(line));

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Sales Returns</p>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="m-0 text-2xl font-semibold text-[#20212a]">
                {saleReturn.returnNumber}
              </h1>
              <SaleReturnStatusBadge status={saleReturn.status} />
            </div>
            <p className="mt-2 text-sm text-[#777985]">
              {units} {units === 1 ? "unit" : "units"} returned on{" "}
              {formatBusinessDay(saleReturn.returnDate)} from{" "}
              <Link
                className="font-semibold text-[#6d3cf5]"
                href={`/dashboard/sales/${saleReturn.sale.id}`}
              >
                {saleReturn.sale.saleNumber}
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="secondary link-button min-h-10" href={SALE_RETURNS_PATH}>
              Back to Returns
            </Link>
            <Link
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#ddd6fe] bg-white px-4 text-xs font-semibold text-[#6d3cf5]"
              href={`/dashboard/sales/${saleReturn.sale.id}`}
            >
              View sale
            </Link>
          </div>
        </div>

        {query.created ? (
          <p className="success-message">
            Return recorded.
            {restockedUnits
              ? ` ${restockedUnits} ${restockedUnits === 1 ? "unit is" : "units are"} back in stock.`
              : ""}
          </p>
        ) : null}
        {query.cancelled ? (
          <p className="success-message">
            Return cancelled. Everything it changed has been put back.
          </p>
        ) : null}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(340px,0.7fr)]">
          <section className={CARD}>
            <h2 className="m-0 text-base font-semibold">Items</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead className="bg-[#f7f7fa] text-[#565762]">
                  <tr>
                    <th className="rounded-l-lg p-3">Product</th>
                    <th className="p-3">Qty</th>
                    <th className="p-3">Unit price</th>
                    <th className="p-3">Stock</th>
                    <th className="rounded-r-lg p-3 text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {saleReturn.items.map((item) => (
                    <tr className="border-b border-[#efeff5]" key={item.id}>
                      <td className="p-3">
                        <strong className="block">{item.productName}</strong>
                        <span className="text-[#85869a]">
                          {item.sku ? `SKU ${item.sku}` : "No SKU"}
                        </span>
                      </td>
                      <td className="p-3">{item.quantity}</td>
                      <td className="p-3">{money(item.unitPrice)}</td>
                      <td className="p-3">
                        {item.restock ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <PackageCheck className="h-3.5 w-3.5" />{" "}
                            {live ? "Back in stock" : "Was restocked"}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                            <PackageX className="h-3.5 w-3.5" /> Kept out
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right font-semibold">{money(item.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={CARD}>
            <h2 className="m-0 text-base font-semibold">Money</h2>
            <dl className="mt-4 grid gap-2 text-sm">
              <Line label="Goods returned" value={money(saleReturn.goodsAmount)} />
              {cents(saleReturn.discountAmount) > 0 ? (
                <Line
                  label="Less their share of the sale discount"
                  value={`− ${money(saleReturn.discountAmount)}`}
                />
              ) : null}
              {cents(saleReturn.taxAmount) > 0 ? (
                <Line
                  label="Plus their share of the tax"
                  value={`+ ${money(saleReturn.taxAmount)}`}
                />
              ) : null}
              <Line label="Worth to the customer" strong value={money(saleReturn.creditAmount)} />
              {cents(saleReturn.dueReduction) > 0 ? (
                <Line label="Taken off what they owed" value={money(saleReturn.dueReduction)} />
              ) : null}
              <Line
                label={
                  cents(saleReturn.refundAmount) > 0
                    ? `Refunded by ${saleRefundMethodLabel(saleReturn.refundMethod)}`
                    : "Refunded"
                }
                strong
                value={money(saleReturn.refundAmount)}
              />
              {saleReturn.refundReference ? (
                <Line label="Transaction ID" value={saleReturn.refundReference} />
              ) : null}
              {keptCents > 0 ? (
                <Line
                  label="Kept by the shop"
                  value={formatMoneyValue((keptCents / 100).toFixed(2), store.currency)}
                />
              ) : null}
            </dl>
            {!live ? (
              <p className="mb-0 mt-3 text-[11px] leading-5 text-[#777985]">
                Cancelled: none of this counts any more. The figures are kept as they were recorded.
              </p>
            ) : null}
          </section>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className={CARD}>
            <h2 className="m-0 text-base font-semibold">Details</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <Tile label="Reason" value={saleReturnReasonLabel(saleReturn.reason)} />
              <Tile
                label="Customer"
                value={
                  saleReturn.customer ? (
                    <span className="inline-flex items-center gap-2">
                      <UserRound className="h-4 w-4 text-[#7c3aed]" />
                      {saleReturn.customer.name}
                      {saleReturn.customer.phone ? ` · ${saleReturn.customer.phone}` : ""}
                    </span>
                  ) : (
                    "Walk-in customer"
                  )
                }
              />
              <Tile
                label="Recorded"
                value={`${moment(saleReturn.createdAt)}${saleReturn.recordedByUserId ? ` by ${people.get(saleReturn.recordedByUserId) ?? "a former team member"}` : ""}`}
              />
              {saleReturn.cancelledAt ? (
                <Tile
                  label="Cancelled"
                  value={`${moment(saleReturn.cancelledAt)}${saleReturn.cancelledByUserId ? ` by ${people.get(saleReturn.cancelledByUserId) ?? "a former team member"}` : ""}`}
                />
              ) : null}
            </dl>
            <div className="mt-4 rounded-lg border border-[#efedf7] bg-[#faf9ff] p-4">
              <span className="text-xs font-semibold text-[#777985]">Note</span>
              <p className="mb-0 mt-2 whitespace-pre-line text-sm leading-6 text-[#20212a]">
                {saleReturn.note ?? "No note added."}
              </p>
            </div>
          </section>

          <section className={CARD}>
            <h2 className="m-0 text-base font-semibold">
              {live ? "Made a mistake?" : "Cancelled"}
            </h2>
            {live ? (
              <>
                <p className="mt-2 text-sm leading-6 text-[#777985]">
                  Cancelling undoes everything this return changed. While it stands,{" "}
                  {saleReturn.sale.saleNumber} cannot be edited or voided.
                </p>
                <SaleReturnCancel
                  action={cancelSaleReturnFormAction.bind(null, saleReturn.id)}
                  consequences={consequences}
                />
              </>
            ) : (
              <p className="mt-2 text-sm leading-6 text-[#777985]">
                This return was cancelled: the restocked units came back out of stock and the sale
                stands as it did before it.
              </p>
            )}
          </section>
        </div>
      </section>
    </DashboardShell>
  );
}

function Line({ label, strong, value }: { label: string; strong?: boolean; value: string }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-[#efedf7] pt-2 font-semibold text-[#20212a]" : "text-[#565762]"}`}
    >
      <dt>{label}</dt>
      <dd className="m-0 whitespace-nowrap">{value}</dd>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-[#efedf7] bg-[#faf9ff] p-4">
      <dt className="text-xs font-semibold text-[#777985]">{label}</dt>
      <dd className="mb-0 mt-2 text-sm font-medium text-[#20212a]">{value}</dd>
    </div>
  );
}
