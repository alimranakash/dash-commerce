import { CalendarDays, Edit3, Eye, Loader2, Plus, Printer, RotateCcw, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { DeleteConfirmationButton } from "../../../components/dashboard/delete-confirmation-button";
import { DashboardQueryForm } from "../../../components/dashboard/dashboard-query-form";
import { DashboardShell } from "../../../components/dashboard/dashboard-shell";
import { DAILY_REPORT_PATH } from "../sale-daily-report";
import { receiptHref, SALE_PAYMENT_METHOD_LABELS, saleMoment } from "../sale-receipt";
import { newSaleReturnHref } from "../sale-return";
import { deleteSaleAction, voidSaleAction } from "../sale.actions";
import type { SalePaymentMethod, SalePaymentStatus, SaleStatus, SaleType } from "../sale.schema";
import { PrivateMetricCard } from "./private-metric-card";
import { SalePaymentStatusBadge, SaleStatusBadge, saleTypeLabel } from "./sale-badges";

type SaleListItem = {
  /** Live returns on the sale. Any at all lock its edit and void. */
  _count?: { returns: number };
  completedAt: Date | null;
  createdAt: Date;
  customer: { name: string; phone: string } | null;
  dueAmount: { toString(): string };
  id: string;
  /** The sale's lines, by name: what the Products column shows. */
  items: Array<{ productName: string; quantity: number; variantId: string | null }>;
  paidAmount: { toString(): string };
  paymentMethod: SalePaymentMethod;
  paymentStatus: SalePaymentStatus;
  saleDate: Date;
  saleNumber: string;
  saleType: SaleType;
  status: SaleStatus;
  total: { toString(): string };
};

type SaleListProps = {
  /** Owners and admins may delete a draft or voided sale; everyone may void. */
  canManage: boolean;
  currency: string;
  dateFrom?: string;
  dateTo?: string;
  error?: string | null;
  filters: {
    payment?: string;
    saleType?: string;
    status?: string;
  };
  message?: string | null;
  metrics: {
    pendingPayments: string;
    thisMonth: string;
    today: string;
    total: string;
  };
  sales: SaleListItem[];
  search?: string;
  storeSlug: string;
  /** The store's own timezone, which the time a sale was rung up is shown in. */
  timeZone: string;
};

export function SaleList({ canManage, currency, dateFrom, dateTo, error, filters, message, metrics, sales, search, storeSlug, timeZone }: SaleListProps) {
  const filtered = Boolean(search || dateFrom || dateTo || filters.payment || filters.saleType || filters.status);

  return (
    <DashboardShell storeSlug={storeSlug}>
      <section className="mx-auto grid max-w-[1480px] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="m-0 text-2xl font-semibold text-[#20212a]">Sales</h1>
            <p className="mt-2 text-sm text-[#777985]">Manage online and offline sales from one place.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#ddd6fe] bg-white px-4 text-xs font-semibold text-[#6d3cf5]" href={DAILY_REPORT_PATH}>
              <CalendarDays className="h-3.5 w-3.5" /> Sales Report
            </Link>
            <Link className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#ddd6fe] bg-white px-4 text-xs font-semibold text-[#6d3cf5]" href="/dashboard/sales/returns">
              <RotateCcw className="h-3.5 w-3.5" /> Sales Returns
            </Link>
            <Link className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-[#6d28d9]" href="/dashboard/sales/new">
              <Plus className="h-3.5 w-3.5" /> New Sale
            </Link>
          </div>
        </div>

        {message ? <p className="success-message">{message}</p> : null}
        {error ? <p className="form-error">{error}</p> : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <PrivateMetricCard label="Total Sales" value={formatMoney(metrics.total, currency)} />
          <MetricCard label="Today's Sales" value={formatMoney(metrics.today, currency)} />
          <PrivateMetricCard label="This Month" value={formatMoney(metrics.thisMonth, currency)} />
          <MetricCard label="Pending Payments" value={formatMoney(metrics.pendingPayments, currency)} />
        </div>

        <section className="rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
          {/* Live: the list follows the search box and the filters as they change, a moment after typing pauses. */}
          <DashboardQueryForm actionPath="/dashboard/sales" className="group mb-5 grid gap-3 lg:grid-cols-[minmax(180px,1fr)_150px_150px_150px_150px_150px_auto]" live>
            <input aria-label="Search sales or customers" autoComplete="off" className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10" defaultValue={search} name="search" placeholder="Search sales or customers" type="search" />
            <input className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none" defaultValue={dateFrom} name="dateFrom" title="Date from" type="date" />
            <input className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none" defaultValue={dateTo} name="dateTo" title="Date to" type="date" />
            <select className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none" defaultValue={filters.status ?? ""} name="status">
              <option value="">All status</option>
              <option value="draft">Draft</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="returned">Returned</option>
            </select>
            <select className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none" defaultValue={filters.saleType ?? ""} name="saleType">
              <option value="">All types</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
            </select>
            <select className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none" defaultValue={filters.payment ?? ""} name="payment">
              <option value="">All payments</option>
              <option value="due">Due</option>
              <option value="paid">Paid</option>
              <option value="partial">Partial</option>
              <option value="unpaid">Unpaid</option>
            </select>
            <button className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white" type="submit">
              <Search aria-hidden="true" className="h-3.5 w-3.5 group-data-pending:hidden" />
              <Loader2 aria-hidden="true" className="hidden h-3.5 w-3.5 animate-spin group-data-pending:block" /> Search
            </button>
          </DashboardQueryForm>

          {sales.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1240px] border-collapse text-left text-xs">
                <thead className="bg-[#f7f7f9] text-[#34353e]">
                  <tr>
                    <th className="rounded-l-md px-4 py-3 font-medium">Sale No</th>
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">Products</th>
                    <th className="px-3 py-3 font-medium">Type</th>
                    <th className="px-3 py-3 font-medium">Total</th>
                    <th className="px-3 py-3 font-medium">Paid</th>
                    <th className="px-3 py-3 font-medium">Due</th>
                    <th className="px-3 py-3 font-medium">Payment</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Date</th>
                    <th className="rounded-r-md px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((sale) => {
                    const returns = sale._count?.returns ?? 0;

                    return (
                      <tr className="border-b border-[#efeff4] transition hover:bg-[#fcfbff]" key={sale.id}>
                        <td className="px-4 py-5 font-semibold text-[#34353e]">{sale.saleNumber}</td>
                        <td className="px-3 py-5">{sale.customer ? <><strong className="block text-[#34353e]">{sale.customer.name}</strong><span className="mt-1 block text-[#85869a]">{sale.customer.phone}</span></> : "Walk-in customer"}</td>
                        <td className="px-3 py-5"><SaleProductsCell items={sale.items} /></td>
                        <td className="px-3 py-5">{saleTypeLabel(sale.saleType)}</td>
                        <td className="px-3 py-5 font-semibold">{formatMoney(sale.total.toString(), currency)}</td>
                        <td className="px-3 py-5">{formatMoney(sale.paidAmount.toString(), currency)}</td>
                        <td className="px-3 py-5">{formatMoney(sale.dueAmount.toString(), currency)}</td>
                        <td className="px-3 py-5"><div className="grid gap-1"><span>{paymentMethodLabel(sale.paymentMethod)}</span><SalePaymentStatusBadge status={sale.paymentStatus} /></div></td>
                        <td className="px-3 py-5">
                          <div className="grid justify-items-start gap-1">
                            <SaleStatusBadge status={sale.status} />
                            {returns > 0 && sale.status !== "RETURNED" ? (
                              <Link className="text-[11px] font-semibold text-[#b45309]" href={`/dashboard/sales/${sale.id}`}>
                                {returns} {returns === 1 ? "return" : "returns"}
                              </Link>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-5 text-[#555660]"><SaleDateCell sale={sale} timeZone={timeZone} /></td>
                        <td className="px-4 py-5">
                          <div className="catalog-row-actions">
                            <Link aria-label={`View ${sale.saleNumber}`} href={`/dashboard/sales/${sale.id}`} title="View sale"><Eye aria-hidden="true" /></Link>
                            <Link aria-label={`Receipt for ${sale.saleNumber}`} href={receiptHref(sale.id)} title="Print receipt"><Printer aria-hidden="true" /></Link>
                            {/* Completed means something is still out with the customer: a sale whose every unit came back is Returned. */}
                            {sale.status === "COMPLETED" ? (
                              <Link aria-label={`Return items from ${sale.saleNumber}`} href={newSaleReturnHref(sale.id)} title="Return items"><RotateCcw aria-hidden="true" /></Link>
                            ) : null}
                            {/* Returns lock a sale's lines and amounts: neither edit nor void is offered. */}
                            {returns > 0 ? null : (
                              <>
                                <Link aria-label={`Edit ${sale.saleNumber}`} href={`/dashboard/sales/${sale.id}/edit`} title="Edit sale"><Edit3 aria-hidden="true" /></Link>
                                <SaleRemoveButton canManage={canManage} sale={sale} />
                              </>
                            )}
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
              <div>
                {filtered ? (
                  <>
                    <h2 className="text-lg font-semibold text-[#20212a]">No sales match</h2>
                    <p className="mt-2 text-sm text-[#777985]">Try another sale number, customer name or phone, or clear the filters.</p>
                    <Link className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]" href="/dashboard/sales" replace scroll={false}>Clear filters</Link>
                  </>
                ) : (
                  <>
                    <h2 className="text-lg font-semibold text-[#20212a]">No sales found</h2>
                    <p className="mt-2 text-sm text-[#777985]">Create an offline sale or wait for online orders to appear here later.</p>
                    <Link className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]" href="/dashboard/sales/new">New Sale</Link>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </section>
    </DashboardShell>
  );
}

/**
 * A sale's one destructive button, and what it does depends on where the sale
 * stands. A live sale is voided: its stock and points go back and it stays in
 * the list as Cancelled. A draft or a voided sale is deleted for good — by an
 * owner or admin only, so for anyone else there is no button rather than one
 * that would be refused. A sale with return records is never deleted.
 */
export function SaleRemoveButton({
  canManage,
  hasReturnRecords = false,
  sale,
  variant = "icon"
}: {
  canManage: boolean;
  /** Any return, cancelled ones included; only the sale's own page knows. */
  hasReturnRecords?: boolean | undefined;
  sale: { id: string; saleNumber: string; status: SaleStatus };
  variant?: "button" | "icon" | undefined;
}) {
  const button = variant === "button";
  const buttonClass = "inline-flex h-10 items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 text-xs font-semibold text-rose-700";
  const icon = <Trash2 aria-hidden="true" {...(button ? { className: "h-3.5 w-3.5" } : {})} />;

  if (sale.status === "DRAFT" || sale.status === "CANCELLED") {
    if (!canManage || hasReturnRecords) return null;

    return (
      <DeleteConfirmationButton
        action={deleteSaleAction.bind(null, sale.id)}
        ariaLabel={`Delete ${sale.saleNumber}`}
        {...(button ? { className: buttonClass } : {})}
        confirm={{
          confirmLabel: "Delete sale",
          description: `${sale.saleNumber} will be removed from your sales for good. ${
            sale.status === "DRAFT"
              ? "It is a draft, so no stock or payment is affected."
              : "It was voided, so it no longer counts in your stock or sales."
          } This cannot be undone.`,
          pendingLabel: "Deleting...",
          title: `Delete ${sale.saleNumber}?`
        }}
        title="Delete sale"
      >
        {icon}
        {button ? "Delete" : null}
      </DeleteConfirmationButton>
    );
  }

  return (
    <DeleteConfirmationButton
      action={voidSaleAction.bind(null, sale.id)}
      ariaLabel={`Void ${sale.saleNumber}`}
      {...(button ? { className: buttonClass } : {})}
      confirm={{
        confirmLabel: "Void sale",
        description: `${sale.saleNumber} will be cancelled: its items go back in stock and any points it earned are taken back. It stays in your sales as Cancelled, and can be deleted from there.`,
        pendingLabel: "Voiding...",
        title: `Void ${sale.saleNumber}?`
      }}
      title="Void sale"
    >
      {icon}
      {button ? "Void" : null}
    </DeleteConfirmationButton>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return <section className="rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]"><span className="text-xs font-semibold text-[#777985]">{label}</span><strong className="mt-2 block text-xl text-[#20212a]">{value}</strong></section>;
}

export function paymentMethodLabel(value: SalePaymentMethod) {
  return SALE_PAYMENT_METHOD_LABELS[value];
}

/** How many of a sale's lines the Products column names before it says "+N more". */
const SALE_LIST_PRODUCTS_SHOWN = 2;

/**
 * What the customer bought, at a glance: the first two lines, each cut to one
 * short line with its quantity, then how many more there are. Hovering the
 * cell lists every line in full.
 */
function SaleProductsCell({ items }: { items: SaleListItem["items"] }) {
  if (!items.length) {
    return <span className="text-[#85869a]">No items</span>;
  }

  const shown = items.slice(0, SALE_LIST_PRODUCTS_SHOWN);
  const more = items.length - shown.length;

  return (
    <div className="grid max-w-[200px] gap-1" title={items.map((item) => `${item.productName} × ${item.quantity}`).join("\n")}>
      {shown.map((item, index) => {
        const name = shortSaleItemName(item.productName, item.variantId !== null);

        return (
          <span className="flex min-w-0 items-baseline gap-1" key={`${item.productName}-${index}`}>
            <span className="truncate text-[#34353e]">{name.title}</span>
            {name.option ? <span className="max-w-[45%] shrink-0 truncate text-[#85869a]">· {name.option}</span> : null}
            {item.quantity > 1 ? <span className="shrink-0 text-[#85869a]">×{item.quantity}</span> : null}
          </span>
        );
      })}
      {more > 0 ? <span className="text-[11px] font-medium text-[#6d3cf5]">+{more} more</span> : null}
    </div>
  );
}

/**
 * A line's name, short. A line sold as an option is stored as "Title - Option"
 * (see `SaleItem.productName`), and the option is what tells two lines of one
 * product apart, so it is split off and kept whole rather than truncated away.
 * A long marketplace-style title is cut at its first " | " or ", " — "Magic
 * Flying Fairy Doll | Hand Sensor…" reads as "Magic Flying Fairy Doll" — and
 * anything still too long is ellipsised by the cell.
 */
export function shortSaleItemName(productName: string, hasOption: boolean) {
  const name = productName.trim();
  const optionAt = hasOption ? name.lastIndexOf(" - ") : -1;
  const base = optionAt > 0 ? name.slice(0, optionAt).trim() : name;
  const option = optionAt > 0 ? name.slice(optionAt + 3).trim() : "";
  const cut = base.search(/\s\|\s|,\s/);
  const title = cut > 0 ? base.slice(0, cut).trim() : base;

  return { option, title: title || name };
}

/** The sale's day, then the time it was rung up — or, for a sale entered later, when it was recorded. */
function SaleDateCell({ sale, timeZone }: { sale: SaleListItem; timeZone: string }) {
  const { day, recorded, time } = saleMoment(sale, timeZone);

  return (
    <div className="grid gap-1 whitespace-nowrap">
      <span>{day}</span>
      {time ? <span className="text-[#85869a]">{time}</span> : null}
      {recorded ? <span className="text-[#85869a]" title="The sale was entered on a later day">Recorded {recorded}</span> : null}
    </div>
  );
}

function formatMoney(value: string, currency: string) {
  return new Intl.NumberFormat("en", { currency, style: "currency" }).format(Number(value));
}
