import { ArrowRight, RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardQueryForm } from "../../../../../components/dashboard/dashboard-query-form";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { SaleStatusBadge } from "../../../../../modules/sales/components/sale-badges";
import { SaleReturnForm } from "../../../../../modules/sales/components/sale-return-form";
import {
  formatBusinessDay,
  formatMoneyValue
} from "../../../../../modules/sales/components/sale-return-parts";
import { dailyReportClock, saleDayOf } from "../../../../../modules/sales/sale-daily-report";
import { SALE_PAYMENT_METHOD_LABELS } from "../../../../../modules/sales/sale-receipt";
import {
  defaultRefundMethod,
  hasReturnableUnits,
  newSaleReturnHref,
  returnableQuantities,
  returnedQuantities,
  SALE_RETURNS_PATH,
  toSaleReturnFacts
} from "../../../../../modules/sales/sale-return";
import { createSaleReturnFormAction } from "../../../../../modules/sales/sale-return.actions";
import {
  findReturnableSales,
  getReturnableSaleForStore
} from "../../../../../modules/sales/sale-return.service";
import { requireStore } from "../../../../../modules/stores/queries";

type NewSaleReturnPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";

export default async function NewSaleReturnPage({ searchParams }: NewSaleReturnPageProps) {
  const store = await requireStore();
  const params = await searchParams;
  const saleId = valueOf(params.saleId);
  const scope = { organizationId: store.organizationId, storeId: store.id };

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="mx-auto grid max-w-[1480px] gap-4">
        {saleId ? (
          <ReturnFromSale saleId={saleId} scope={scope} store={store} />
        ) : (
          <PickSale scope={scope} search={valueOf(params.search)} store={store} />
        )}
      </section>
    </DashboardShell>
  );
}

type PageStore = { currency: string; timezone: string };
type PageScope = { organizationId: string; storeId: string };

async function ReturnFromSale({
  saleId,
  scope,
  store
}: {
  saleId: string;
  scope: PageScope;
  store: PageStore;
}) {
  const sale = await getReturnableSaleForStore(scope, saleId);

  if (!sale) notFound();

  const facts = toSaleReturnFacts(sale);
  const returned = returnedQuantities(facts.liveReturns);
  const returnable = returnableQuantities(facts);
  const saleHref = `/dashboard/sales/${sale.id}`;
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="eyebrow">Sales Returns</p>
        <h1 className="m-0 text-2xl font-semibold text-[#20212a]">
          Return items from {sale.saleNumber}
        </h1>
        <p className="mt-2 text-sm text-[#777985]">
          {sale.customer ? `${sale.customer.name} · ` : "Walk-in customer · "}sold{" "}
          {formatBusinessDay(sale.saleDate)} · {formatMoneyValue(sale.total, store.currency)} total,{" "}
          {formatMoneyValue(sale.paidAmount, store.currency)} paid by{" "}
          {SALE_PAYMENT_METHOD_LABELS[sale.paymentMethod]}
          {Number(sale.dueAmount.toString()) > 0
            ? `, ${formatMoneyValue(sale.dueAmount, store.currency)} still owed`
            : ""}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className="secondary link-button min-h-10" href={newSaleReturnHref()}>
          Choose another sale
        </Link>
        <Link className="secondary link-button min-h-10" href={saleHref}>
          View sale
        </Link>
      </div>
    </div>
  );

  if (sale.status !== "COMPLETED" || !hasReturnableUnits(facts)) {
    return (
      <>
        {header}
        <section className={`${CARD} grid min-h-[320px] place-items-center text-center`}>
          <div className="max-w-md">
            <div className="flex justify-center">
              <SaleStatusBadge status={sale.status} />
            </div>
            <h2 className="mb-0 mt-4 text-lg font-semibold text-[#20212a]">
              Nothing on this sale can be returned
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#777985]">
              {sale.status === "DRAFT"
                ? "A draft never took anything out of stock or took any money. Complete or delete it instead."
                : sale.status === "CANCELLED"
                  ? "A voided sale already put its items back in stock."
                  : "Every item on this sale has already come back."}
            </p>
            <Link
              className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]"
              href={saleHref}
            >
              Back to the sale
            </Link>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {header}
      <SaleReturnForm
        action={createSaleReturnFormAction.bind(null, sale.id)}
        cancelHref={saleHref}
        currency={store.currency}
        defaultRefundMethod={defaultRefundMethod(sale.paymentMethod)}
        facts={facts}
        lines={sale.items.map((item) => ({
          id: item.id,
          productName: item.productName,
          quantity: item.quantity,
          returnable: returnable.get(item.id) ?? 0,
          returned: returned.get(item.id) ?? 0,
          sku: item.sku,
          total: item.total.toString(),
          unitPrice: item.unitPrice.toString()
        }))}
        saleDay={saleDayOf(sale.saleDate)}
        today={dailyReportClock(store.timezone).today}
      />
    </>
  );
}

async function PickSale({
  scope,
  search,
  store
}: {
  scope: PageScope;
  search: string;
  store: PageStore;
}) {
  const sales = (await findReturnableSales(scope, search)).filter((sale) =>
    hasReturnableUnits({
      items: sale.items,
      liveReturns: sale.returns.map((saleReturn) => ({ lines: saleReturn.items }))
    })
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Sales Returns</p>
          <h1 className="m-0 text-2xl font-semibold text-[#20212a]">New return</h1>
          <p className="mt-2 text-sm text-[#777985]">
            Find the sale the items came from — by sale number, or the customer&apos;s name or
            phone.
          </p>
        </div>
        <Link className="secondary link-button min-h-10" href={SALE_RETURNS_PATH}>
          Back to Returns
        </Link>
      </div>

      <section className={CARD}>
        <DashboardQueryForm
          actionPath={`${SALE_RETURNS_PATH}/new`}
          className="mb-5 grid gap-3 sm:grid-cols-[minmax(200px,1fr)_auto]"
        >
          <input
            autoFocus
            className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none focus:border-[#8b5cf6]"
            defaultValue={search}
            name="search"
            placeholder="SALE-000123, customer name or phone"
            type="search"
          />
          <button
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white"
            type="submit"
          >
            <Search className="h-3.5 w-3.5" /> Find sale
          </button>
        </DashboardQueryForm>

        {sales.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead className="bg-[#f7f7f9] text-[#34353e]">
                <tr>
                  <th className="rounded-l-md px-4 py-3 font-medium">Sale No</th>
                  <th className="px-3 py-3 font-medium">Date</th>
                  <th className="px-3 py-3 font-medium">Customer</th>
                  <th className="px-3 py-3 font-medium">Items</th>
                  <th className="px-3 py-3 font-medium">Total</th>
                  <th className="rounded-r-md px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr
                    className="border-b border-[#efeff4] transition hover:bg-[#fcfbff]"
                    key={sale.id}
                  >
                    <td className="px-4 py-4 font-semibold text-[#34353e]">{sale.saleNumber}</td>
                    <td className="px-3 py-4 whitespace-nowrap">
                      {formatBusinessDay(sale.saleDate)}
                    </td>
                    <td className="px-3 py-4">
                      {sale.customer ? (
                        <>
                          <strong className="block text-[#34353e]">{sale.customer.name}</strong>
                          <span className="mt-1 block text-[#85869a]">{sale.customer.phone}</span>
                        </>
                      ) : (
                        "Walk-in customer"
                      )}
                    </td>
                    <td className="max-w-[320px] px-3 py-4 text-[#565762]">
                      {itemSummary(sale.items)}
                    </td>
                    <td className="px-3 py-4 font-semibold">
                      {formatMoneyValue(sale.total, store.currency)}
                    </td>
                    <td className="px-4 py-4 text-right">
                      <Link
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#ddd6fe] bg-white px-3 text-xs font-semibold text-[#6d3cf5]"
                        href={newSaleReturnHref(sale.id)}
                      >
                        Return items <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid min-h-[280px] place-items-center text-center">
            <div className="max-w-md">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#f3f0ff] text-[#7c3aed]">
                <RotateCcw className="h-7 w-7" />
              </span>
              <h2 className="mb-0 mt-4 text-lg font-semibold text-[#20212a]">
                {search ? "No completed sale matches" : "No completed sales to return from"}
              </h2>
              <p className="mt-2 text-sm leading-6 text-[#777985]">
                Only completed sales with items not yet returned are listed. Drafts, voided sales
                and fully returned ones are left out.
              </p>
            </div>
          </div>
        )}
        {sales.length ? (
          <p className="mb-0 mt-3 text-[11px] text-[#85869a]">
            Recent completed sales with items left to return. Search by sale number to find an older
            one.
          </p>
        ) : null}
      </section>
    </>
  );
}

function itemSummary(items: ReadonlyArray<{ productName: string; quantity: number }>) {
  const [first, ...rest] = items;

  if (!first) return "-";

  const units = items.reduce((sum, item) => sum + item.quantity, 0);

  return `${first.productName}${rest.length ? ` and ${rest.length} more` : ""} · ${units} ${units === 1 ? "unit" : "units"}`;
}

function valueOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
