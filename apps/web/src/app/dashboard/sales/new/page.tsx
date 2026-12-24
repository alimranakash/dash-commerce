import Link from "next/link";
import { DashboardShell } from "../../../../components/dashboard/dashboard-shell";
import { getCustomerRecordsForStore } from "../../../../modules/customers/customer.repository";
import { getLoyaltyCapability } from "../../../../modules/loyalty/loyalty.service";
import { getProductTaxonomyNamesByProduct } from "../../../../modules/products/product-taxonomy.service";
import { getStoreVariantOptions } from "../../../../modules/products/product-variants.service";
import { getProductsForStore } from "../../../../modules/products/product.service";
import { SaleForm } from "../../../../modules/sales/components/sale-form";
import { toSaleCustomerOption } from "../../../../modules/sales/sale-customer";
import { toSaleProductOptions } from "../../../../modules/sales/sale-products";
import { getSaleSmsOffer } from "../../../../modules/sales/sale-sms.service";
import { createSaleFormAction } from "../../../../modules/sales/sale.actions";
import { requireStore } from "../../../../modules/stores/queries";

export default async function NewSalePage() {
  const store = await requireStore();
  const [products, variantsByProduct, taxonomyByProduct, customers, loyalty, smsOffer] = await Promise.all([
    getProductsForStore(store.id),
    getStoreVariantOptions(store.id),
    getProductTaxonomyNamesByProduct(store.id),
    getCustomerRecordsForStore(store.id),
    getLoyaltyCapability(store.id),
    getSaleSmsOffer(store.id)
  ]);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <div className="resource-header">
          <div>
            <p className="eyebrow">Sales</p>
            <h1>New sale</h1>
            <p className="auth-copy">
              Scan each item&apos;s barcode into the cart, choose the customer, then take payment.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className="secondary link-button" href="/dashboard/products/barcodes">Print labels</Link>
            <Link className="secondary link-button" href="/dashboard/sales">Back</Link>
          </div>
        </div>
        <SaleForm
          action={createSaleFormAction}
          cancelHref="/dashboard/sales"
          currency={store.currency}
          customers={customers.map((customer) => toSaleCustomerOption(store.id, customer))}
          loyaltyLive={loyalty.live}
          products={toSaleProductOptions(products, variantsByProduct, taxonomyByProduct)}
          smsOffer={smsOffer.complete}
        />
      </section>
    </DashboardShell>
  );
}
