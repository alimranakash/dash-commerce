import { Eye, Plus, RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { DashboardQueryForm } from "../../../../components/dashboard/dashboard-query-form";
import { DashboardShell } from "../../../../components/dashboard/dashboard-shell";
import {
  formatBusinessDay,
  formatMoneyValue,
  SaleReturnStatusBadge
} from "../../../../modules/sales/components/sale-return-parts";
import {
  newSaleReturnHref,
  SALE_RETURNS_PATH,
  saleRefundMethodLabel,
  saleReturnHref,
  saleReturnReasonLabel
} from "../../../../modules/sales/sale-return";
import {
  getSaleReturnsForStore,
  getSaleReturnTotals,
  type SaleReturnFilters
} from "../../../../modules/sales/sale-return.service";
import { requireStore } from "../../../../modules/stores/queries";

type SalesReturnsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";
const FIELD =
  "h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none focus:border-[#8b5cf6]";

export default async function SalesReturnsPage({ searchParams }: SalesReturnsPageProps) {
  const store = await requireStore();
  const params = await searchParams;
  const search = valueOf(params.search);
  const dateFrom = valueOf(params.dateFrom);
  const dateTo = valueOf(params.dateTo);
  const status = statusFromParam(valueOf(params.status));
  const filters: SaleReturnFilters = {
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    search,
    status
  };
  const scope = { organizationId: store.organizationId, storeId: store.id };
  const [returns, totals] = await Promise.all([
    getSaleReturnsForStore(scope, filters),
    getSaleReturnTotals(scope, filters)
  ]);
  const filtered = Boolean(search || dateFrom || dateTo || status !== "ALL");

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="mx-auto grid max-w-[1480px] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="m-0 text-2xl font-semibold text-[#20212a]">Sales Returns</h1>
            <p className="mt-2 text-sm text-[#777985]">
              Items customers brought back from counter sales: what went back on the shelf and what
              went back to them.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className="secondary link-button min-h-10" href="/dashboard/sales">
              Back to Sales
            </Link>
            <Link
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-[#6d28d9]"
              href={newSaleReturnHref()}
            >
              <Plus className="h-3.5 w-3.5" /> New Return
            </Link>
          </div>
        </div>

        {params.cancelled ? <p className="success-message">Return cancelled.</p> : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            detail={
              filtered ? "Matching the filters, cancelled ones left out" : "Cancelled ones left out"
            }
            label="Returns"
            value={String(totals.count)}
          />
          <MetricCard
            detail="Handed back to customers"
            label="Refunded"
            value={formatMoneyValue(totals.refunded, store.currency)}
          />
          <MetricCard
            detail="Taken off balances customers still owed"
            label="Credited to dues"
            value={formatMoneyValue(totals.dueReduction, store.currency)}
          />
          <MetricCard
            detail={`${totals.restockedUnits} put back in stock`}
            label="Units returned"
            value={String(totals.units)}
          />
        </div>

        <section className={CARD}>
          <DashboardQueryForm
            actionPath={SALE_RETURNS_PATH}
            className="mb-5 grid gap-3 lg:grid-cols-[minmax(200px,1fr)_150px_150px_160px_auto]"
          >
            <input
              className={FIELD}
              defaultValue={search}
              name="search"
              placeholder="Return, sale, customer or product"
              type="search"
            />
            <input
              className={FIELD}
              defaultValue={dateFrom}
              name="dateFrom"
              title="Returned from"
              type="date"
            />
            <input
              className={FIELD}
              defaultValue={dateTo}
              name="dateTo"
              title="Returned to"
              type="date"
            />
            <select
              className={FIELD}
              defaultValue={status === "ALL" ? "" : status.toLowerCase()}
              name="status"
            >
              <option value="">All returns</option>
              <option value="completed">Returned</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <button
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white"
              type="submit"
            >
              <Search className="h-3.5 w-3.5" /> Search
            </button>
          </DashboardQueryForm>

          {returns.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border-collapse text-left text-xs">
                <thead className="bg-[#f7f7f9] text-[#34353e]">
                  <tr>
                    <th className="rounded-l-md px-4 py-3 font-medium">Return No</th>
                    <th className="px-3 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Sale</th>
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">Units</th>
                    <th className="px-3 py-3 font-medium">Reason</th>
                    <th className="px-3 py-3 font-medium">Worth</th>
                    <th className="px-3 py-3 font-medium">Refunded</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="rounded-r-md px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {returns.map((saleReturn) => {
                    const units = saleReturn.items.reduce((sum, item) => sum + item.quantity, 0);
                    const restocked = saleReturn.items.reduce(
                      (sum, item) => sum + (item.restock ? item.quantity : 0),
                      0
                    );
                    const refunded = Number(saleReturn.refundAmount.toString()) > 0;

                    return (
                      <tr
                        className={`border-b border-[#efeff4] transition hover:bg-[#fcfbff] ${saleReturn.status === "CANCELLED" ? "text-[#9a9bab]" : ""}`}
                        key={saleReturn.id}
                      >
                        <td className="px-4 py-5 font-semibold text-[#34353e]">
                          <Link href={saleReturnHref(saleReturn.id)}>
                            {saleReturn.returnNumber}
                          </Link>
                        </td>
                        <td className="px-3 py-5 whitespace-nowrap">
                          {formatBusinessDay(saleReturn.returnDate)}
                        </td>
                        <td className="px-3 py-5">
                          <Link
                            className="font-semibold text-[#6d3cf5]"
                            href={`/dashboard/sales/${saleReturn.sale.id}`}
                          >
                            {saleReturn.sale.saleNumber}
                          </Link>
                        </td>
                        <td className="px-3 py-5">
                          {saleReturn.customer ? (
                            <>
                              <strong className="block text-[#34353e]">
                                {saleReturn.customer.name}
                              </strong>
                              <span className="mt-1 block text-[#85869a]">
                                {saleReturn.customer.phone}
                              </span>
                            </>
                          ) : (
                            "Walk-in customer"
                          )}
                        </td>
                        <td className="px-3 py-5">
                          {units}
                          <span className="block text-[#85869a]">
                            {restocked === units
                              ? "All restocked"
                              : restocked
                                ? `${restocked} restocked`
                                : "None restocked"}
                          </span>
                        </td>
                        <td className="px-3 py-5">{saleReturnReasonLabel(saleReturn.reason)}</td>
                        <td className="px-3 py-5 font-semibold">
                          {formatMoneyValue(saleReturn.creditAmount, store.currency)}
                        </td>
                        <td className="px-3 py-5">
                          {formatMoneyValue(saleReturn.refundAmount, store.currency)}
                          <span className="block text-[#85869a]">
                            {refunded
                              ? saleRefundMethodLabel(saleReturn.refundMethod)
                              : Number(saleReturn.dueReduction.toString()) > 0
                                ? "Taken off the due"
                                : "No refund"}
                          </span>
                        </td>
                        <td className="px-3 py-5">
                          <SaleReturnStatusBadge status={saleReturn.status} />
                        </td>
                        <td className="px-4 py-5">
                          <div className="catalog-row-actions">
                            <Link
                              aria-label={`View ${saleReturn.returnNumber}`}
                              href={saleReturnHref(saleReturn.id)}
                              title="View return"
                            >
                              <Eye aria-hidden="true" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid min-h-[360px] place-items-center text-center">
              <div className="max-w-md">
                <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#f3f0ff] text-[#7c3aed]">
                  <RotateCcw className="h-7 w-7" />
                </span>
                <h2 className="mb-0 mt-4 text-lg font-semibold text-[#20212a]">
                  {filtered ? "No returns match" : "No returns yet"}
                </h2>
                <p className="mt-2 text-sm leading-6 text-[#777985]">
                  {filtered
                    ? "Try another search or a wider date range."
                    : "When a customer brings something back, record it here: the items go back in stock and the refund is kept on record."}
                </p>
                {filtered ? null : (
                  <Link
                    className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]"
                    href={newSaleReturnHref()}
                  >
                    Record a return
                  </Link>
                )}
              </div>
            </div>
          )}
        </section>
      </section>
    </DashboardShell>
  );
}

function MetricCard({ detail, label, value }: { detail: string; label: string; value: string }) {
  return (
    <section className={CARD}>
      <span className="text-xs font-semibold text-[#777985]">{label}</span>
      <strong className="mt-2 block text-xl text-[#20212a]">{value}</strong>
      <span className="mt-1 block text-[11px] text-[#85869a]">{detail}</span>
    </section>
  );
}

function valueOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function statusFromParam(value: string): NonNullable<SaleReturnFilters["status"]> {
  const upper = value.toUpperCase();

  return upper === "COMPLETED" || upper === "CANCELLED" ? upper : "ALL";
}
