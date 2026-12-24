import { Lock, RotateCcw } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { getCustomerRecordsForStore } from "../../../../../modules/customers/customer.repository";
import {
  getLoyaltyCapability,
  isSaleOptedIn
} from "../../../../../modules/loyalty/loyalty.service";
import { getProductTaxonomyNamesByProduct } from "../../../../../modules/products/product-taxonomy.service";
import { getStoreVariantOptions } from "../../../../../modules/products/product-variants.service";
import { getProductsForStore } from "../../../../../modules/products/product.service";
import { SaleForm } from "../../../../../modules/sales/components/sale-form";
import { toSaleCustomerOption } from "../../../../../modules/sales/sale-customer";
import { toSaleProductOptions } from "../../../../../modules/sales/sale-products";
import {
  newSaleReturnHref,
  SALE_LOCKED_BY_RETURNS_MESSAGE
} from "../../../../../modules/sales/sale-return";
import { getSaleSmsOffer } from "../../../../../modules/sales/sale-sms.service";
import { updateSaleFormAction } from "../../../../../modules/sales/sale.actions";
import { getSaleByIdForStore } from "../../../../../modules/sales/sale.service";
import { requireStore } from "../../../../../modules/stores/queries";

type EditSalePageProps = {
  params: Promise<{ saleId: string }>;
};

export default async function EditSalePage({ params }: EditSalePageProps) {
  const store = await requireStore();
  const { saleId } = await params;
  const [sale, products, variantsByProduct, taxonomyByProduct, customers, loyalty, smsOffer] =
    await Promise.all([
      getSaleByIdForStore(store.organizationId, store.id, saleId),
      getProductsForStore(store.id),
      getStoreVariantOptions(store.id),
      getProductTaxonomyNamesByProduct(store.id),
      getCustomerRecordsForStore(store.id),
      getLoyaltyCapability(store.id),
      getSaleSmsOffer(store.id)
    ]);

  if (!sale) notFound();

  // Its returns name its lines, and an edit rebuilds them: say so instead of offering a form that would be refused.
  if (sale.returns.some((saleReturn) => saleReturn.status === "COMPLETED")) {
    return (
      <DashboardShell storeSlug={store.slug}>
        <section className="resource-page max-w-none">
          <div className="resource-header">
            <div>
              <p className="eyebrow">Sales</p>
              <h1>Edit {sale.saleNumber}</h1>
            </div>
            <Link className="secondary link-button" href={`/dashboard/sales/${sale.id}`}>Back</Link>
          </div>
          <section className="grid min-h-[320px] place-items-center rounded-xl border border-[#ececf5] bg-white p-8 text-center">
            <div className="max-w-md">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-700"><Lock className="h-7 w-7" /></span>
              <h2 className="mb-0 mt-4 text-lg font-semibold text-[#20212a]">This sale is locked by its returns</h2>
              <p className="mt-2 text-sm leading-6 text-[#777985]">{SALE_LOCKED_BY_RETURNS_MESSAGE} A balance can still be paid from the sale&apos;s page.</p>
              <Link className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]" href={`/dashboard/sales/${sale.id}`}>Back to the sale</Link>
            </div>
          </section>
        </section>
      </DashboardShell>
    );
  }

  const loyaltyOptedIn = await isSaleOptedIn(store.id, sale);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <div className="resource-header">
          <div>
            <p className="eyebrow">Sales</p>
            <h1>Edit {sale.saleNumber}</h1>
            <p className="auth-copy">Update sale items, payment, and status.</p>
          </div>
          <Link className="secondary link-button" href={`/dashboard/sales/${sale.id}`}>Back</Link>
        </div>
        {/* Lowering a quantity here would restock with no record of why or of the refund: point at the return instead. */}
        {sale.status === "COMPLETED" ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ddd6fe] bg-[#f7f4ff] px-4 py-3">
            <p className="m-0 text-sm leading-6 text-[#555660]">
              <strong className="text-[#6d3cf5]">Customer brought something back?</strong> Record it as a return instead of editing the sale: it puts the items back in stock and records the refund.
            </p>
            <Link className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#7c3aed] px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-[#6d28d9]" href={newSaleReturnHref(sale.id)}>
              <RotateCcw className="h-3.5 w-3.5" /> Return items
            </Link>
          </div>
        ) : null}
        <SaleForm
          action={updateSaleFormAction.bind(null, sale.id)}
          cancelHref={`/dashboard/sales/${sale.id}`}
          currency={store.currency}
          customers={customers.map((customer) => toSaleCustomerOption(store.id, customer))}
          loyaltyLive={loyalty.live}
          products={toSaleProductOptions(products, variantsByProduct, taxonomyByProduct)}
          sale={{
            customerId: sale.customerId,
            // `discount` stores both; each field reopens holding its own part.
            discount: sale.discount.minus(sale.extraDiscount).toFixed(2),
            extraDiscount: sale.extraDiscount.toFixed(2),
            items: sale.items.map((item) => ({
              discount: item.discount.toString(),
              id: item.id,
              productId: item.productId,
              quantity: item.quantity,
              unitPrice: item.unitPrice.toString(),
              // Blank on lines written before options were tracked on sales:
              // the form then asks which option, if the product has any.
              variantId: item.variantId ?? ""
            })),
            loyaltyOptedIn,
            notes: sale.notes,
            paidAmount: sale.paidAmount.toString(),
            paymentMethod: sale.paymentMethod,
            saleDate: toDateInputValue(sale.saleDate),
            saleType: sale.saleType,
            shipping: sale.shipping.toString(),
            status: sale.status,
            tax: sale.tax.toString()
          }}
          smsOffer={smsOffer.complete}
        />
      </section>
    </DashboardShell>
  );
}

function toDateInputValue(value: Date) {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");

  return `${value.getFullYear()}-${month}-${day}`;
}
