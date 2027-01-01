import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { BILLING_UPGRADE_PATH } from "../../../../../modules/billing/components/paid-badge";
import { getAiContentDefaults } from "../../../../../modules/ai-provider/ai-provider.service";
import { ProductContentStudio } from "../../../../../modules/product-content/components/product-content-studio";
import {
  canGenerateProductContent,
  getProductContentForStore,
  ProductContentNotFoundError
} from "../../../../../modules/product-content/product-content.service";
import { receiptTimeZone } from "../../../../../modules/sales/sale-receipt";
import { requireStore } from "../../../../../modules/stores/queries";

type ProductContentPageProps = {
  params: Promise<{
    productId: string;
  }>;
};

/**
 * Dashboard → Products → a product → AI Content Studio.
 *
 * A page of its own rather than a card inside the product editor. The editor's
 * Save writes variants, relations and taxonomy in one go, so a studio living
 * inside it would either apply into an unsaved form or write behind the form's
 * back — and "Apply" has to mean the copy is on the product. Here it does.
 *
 * `requireStore()` matches the product editor: writing product copy is ordinary
 * catalogue work. Whether *generating* is available is a separate and narrower
 * question — `canGenerateProductContent` answers it from the plan alone, and a
 * provider key of the store's own only chooses the engine. Editing and saving are
 * never gated, and the actions re-check for themselves.
 */
export default async function ProductContentPage({ params }: ProductContentPageProps) {
  const store = await requireStore();
  const { productId } = await params;

  const [content, aiEnabled, defaults] = await Promise.all([
    getProductContentForStore(store.id, productId).catch((error: unknown) => {
      if (error instanceof ProductContentNotFoundError) {
        return null;
      }

      throw error;
    }),
    canGenerateProductContent(store.id),
    getAiContentDefaults(store.id)
  ]);

  if (!content) {
    notFound();
  }

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page">
        <div className="resource-header">
          <div>
            <p className="eyebrow">StoreIM AI</p>
            <h1>Product Content Studio</h1>
            <p className="auth-copy">
              Write the storefront copy, SEO fields, and social caption for {content.productTitle}.
            </p>
          </div>
          <Link className="secondary link-button" href={`/dashboard/products/${productId}/edit`}>
            Back to product
          </Link>
        </div>

        <ProductContentStudio
          aiEnabled={aiEnabled}
          billingHref={BILLING_UPGRADE_PATH}
          defaultLanguage={defaults.language}
          defaultTone={defaults.tone}
          lastGeneratedAt={
            content.lastGeneratedAt
              ? content.lastGeneratedAt.toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  timeZone: receiptTimeZone(store.timezone),
                  year: "numeric"
                })
              : null
          }
          productId={content.productId}
          productTitle={content.productTitle}
          values={content.values}
        />
      </section>
    </DashboardShell>
  );
}
