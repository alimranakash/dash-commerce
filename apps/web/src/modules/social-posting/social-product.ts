import { getProductContentRecord } from "../product-content/product-content.repository";
import { productDescriptionText } from "../products/product-description";
import { getProductVariantConfiguration } from "../products/product-variants.service";
import { storefrontCanonicalUrl } from "../seo/page-metadata";
import { getStorefrontBySlug } from "../storefront/resolver";
import { captionPrices, type CaptionProduct } from "./social-caption";
import { getProductForPosting } from "./social-posting.repository";

export type PostingStore = { currency: string; id: string; name: string; slug: string };

/**
 * A product as the storefront shows it at this moment, for the words of a post
 * and the pictures of a reel. Null while it is not on the storefront.
 */
export async function loadPostingProduct(store: PostingStore, productId: string, hashtags: string) {
  const product = await getProductForPosting(store.id, productId);

  if (!product) {
    return null;
  }

  const [storefront, content, options] = await Promise.all([
    getStorefrontBySlug(store.slug),
    getProductContentRecord(store.id, productId),
    getProductVariantConfiguration(store.id, productId)
  ]);

  if (!storefront) {
    return null;
  }

  const compareAtPrice = product.compareAtPrice === null ? null : Number(product.compareAtPrice);
  const price = Number(product.price);
  const prices = captionPrices({
    compareAtPrice,
    currency: store.currency,
    price,
    variantPrices: options.variants
      .filter((variant) => variant.status === "ACTIVE")
      .map((variant) => Number(variant.price))
  });
  const link = storefrontCanonicalUrl(storefront, `/products/${product.slug}`);
  const caption: CaptionProduct = {
    ...prices,
    description:
      productDescriptionText(product.shortDescription) ||
      productDescriptionText(product.description) ||
      "",
    hashtags,
    link,
    store: store.name,
    title: product.title
  };

  return {
    caption,
    custom: content?.socialCaption ?? null,
    // Only beside an old price the storefront strikes through as well.
    discount:
      prices.oldPrice && compareAtPrice ? Math.round((1 - price / compareAtPrice) * 100) : 0,
    images: product.images.map((image) => image.url),
    look: {
      accent: storefront.themeSetting?.primaryColor ?? null,
      logoUrl: storefront.setting?.logoUrl ?? null,
      site: new URL(link).host
    }
  };
}

export type PostingProduct = NonNullable<Awaited<ReturnType<typeof loadPostingProduct>>>;
