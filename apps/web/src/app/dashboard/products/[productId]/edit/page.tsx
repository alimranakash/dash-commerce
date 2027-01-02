import { notFound } from "next/navigation";
import Link from "next/link";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { getCategoriesForStore } from "../../../../../modules/categories/category.service";
import {
  canGenerateProductContent,
  getProductContentFields
} from "../../../../../modules/product-content/product-content.service";
import { ProductStockHistory } from "../../../../../modules/inventory/components/product-stock-history";
import { getStockMovementsForProduct } from "../../../../../modules/inventory/inventory.service";
import { getPlatformRootDomain } from "../../../../../lib/host-routing";
import {
  getProductRelationCandidates,
  getProductRelationSelections,
  getProductRelationSuggestions
} from "../../../../../modules/merchandising/merchandising.service";
import { ProductForm } from "../../../../../modules/products/components/product-form";
import { updateProductFormAction } from "../../../../../modules/products/product.actions";
import {
  getProductCategoryAssignmentIds,
  getProductTaxonomyIds,
  getProductTaxonomyItems
} from "../../../../../modules/products/product-taxonomy.service";
import { getProductVariantConfiguration } from "../../../../../modules/products/product-variants.service";
import { getProductByIdForStore } from "../../../../../modules/products/product.service";
import { ProductShareCard } from "../../../../../modules/social-posting/components/product-share-card";
import {
  getSocialPostingSettings,
  listSocialAccounts
} from "../../../../../modules/social-posting/social-accounts.service";
import { listSocialPosts } from "../../../../../modules/social-posting/social-posts.service";
import { requireStore } from "../../../../../modules/stores/queries";

type EditProductPageProps = {
  params: Promise<{
    productId: string;
  }>;
};

export default async function EditProductPage({ params }: EditProductPageProps) {
  const store = await requireStore();
  const { productId } = await params;
  const [
    product,
    categories,
    stockMovements,
    tags,
    brands,
    selectedTagIds,
    selectedBrandIds,
    selectedCategoryIds,
    variantConfiguration,
    relationCandidates,
    relationSelections,
    relationSuggestions,
    content,
    aiEnabled,
    socialAccounts,
    socialSettings,
    socialPosts
  ] = await Promise.all([
    getProductByIdForStore(store.id, productId),
    getCategoriesForStore(store.id),
    getStockMovementsForProduct(store.organizationId, store.id, productId, 8),
    getProductTaxonomyItems(store.id, "TAG"),
    getProductTaxonomyItems(store.id, "BRAND"),
    getProductTaxonomyIds(store.id, productId, "TAG"),
    getProductTaxonomyIds(store.id, productId, "BRAND"),
    getProductCategoryAssignmentIds(store.id, productId),
    getProductVariantConfiguration(store.id, productId),
    getProductRelationCandidates(store.id),
    getProductRelationSelections(store.id, productId),
    getProductRelationSuggestions(store.id, productId),
    getProductContentFields(store.id, productId),
    canGenerateProductContent(store.id),
    listSocialAccounts(store.id),
    getSocialPostingSettings(store.id),
    listSocialPosts(store.id, 10, productId)
  ]);

  if (!product) {
    notFound();
  }

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page">
        <div className="resource-header">
          <div>
            <p className="eyebrow">Catalog</p>
            <h1>Edit product</h1>
            <p className="auth-copy">Update product details for {product.title}.</p>
          </div>
          <div className="resource-header-actions">
            <Link
              className="secondary link-button"
              href={`/dashboard/products/${product.id}/content`}
            >
              AI Content Studio
            </Link>
            <Link className="secondary link-button" href="/dashboard/products">
              Back
            </Link>
          </div>
        </div>
        <ProductForm
          action={updateProductFormAction.bind(null, product.id)}
          aiEnabled={aiEnabled}
          brands={brands.map((brand) => ({
            id: brand.id,
            name: brand.name
          }))}
          categories={categories.map((category) => ({
            id: category.id,
            name: category.name
          }))}
          currency={store.currency}
          platformDomain={getPlatformRootDomain()}
          product={{
            id: product.id,
            title: product.title,
            slug: product.slug,
            content: {
              features: content?.features ?? undefined,
              keywords: content?.keywords ?? undefined,
              metaDescription: content?.metaDescription ?? undefined,
              seoTitle: content?.seoTitle ?? undefined,
              socialCaption: content?.socialCaption ?? undefined
            },
            shortDescription: product.shortDescription ?? undefined,
            description: product.description ?? undefined,
            sku: product.sku ?? undefined,
            // Posted back on every save; leaving it out would clear the code
            // printed on every label already stuck to this product.
            barcode: product.barcode ?? undefined,
            price: product.price.toString(),
            compareAtPrice: product.compareAtPrice?.toString(),
            costPrice: product.costPrice?.toString(),
            stockQuantity: product.stockQuantity,
            lowStockThreshold: product.lowStockThreshold,
            // Without these the form opened with both boxes clear and the date
            // empty, so saving the product for any other reason switched
            // pre-orders and free delivery off and dropped the ship date.
            allowPreorder: product.allowPreorder,
            freeShipping: product.freeShipping,
            preorderReleaseAt: product.preorderReleaseAt,
            categoryId: product.categoryId ?? undefined,
            categoryIds: selectedCategoryIds.length
              ? selectedCategoryIds
              : product.categoryId
                ? [product.categoryId]
                : [],
            status: product.status,
            visibility: product.visibility,
            brandIds: selectedBrandIds,
            imageUrls: product.images.slice(0, 4).map((image) => image.url),
            tagIds: selectedTagIds,
            variantConfiguration
          }}
          relationCandidates={relationCandidates}
          relationSelections={relationSelections}
          relationSuggestions={relationSuggestions}
          storeSlug={store.slug}
          submitLabel="Save product"
          tags={tags.map((tag) => ({
            id: tag.id,
            name: tag.name
          }))}
        />
        <ProductShareCard
          accounts={socialAccounts}
          live={product.status === "ACTIVE" && product.visibility === "PUBLIC"}
          postAs={socialSettings.postAs}
          posts={socialPosts}
          productId={product.id}
        />
        <ProductStockHistory movements={stockMovements} productId={product.id} />
      </section>
    </DashboardShell>
  );
}
