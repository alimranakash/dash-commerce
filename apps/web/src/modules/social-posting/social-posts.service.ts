import { hasPlanFeature } from "../billing/subscription-limits";
import { getProductContentRecord } from "../product-content/product-content.repository";
import { productDescriptionText } from "../products/product-description";
import { getProductVariantConfiguration } from "../products/product-variants.service";
import { storefrontCanonicalUrl } from "../seo/page-metadata";
import { getStorefrontBySlug } from "../storefront/resolver";
import type { PublishOutcome, PublishState, SocialPostContent } from "./providers/provider.types";
import { SOCIAL_PUBLISHERS } from "./providers/registry";
import { SocialApiError } from "./providers/social-http";
import {
  accountForPosting,
  getSocialPostingSettings,
  listSocialAccounts,
  renewDueAccounts,
  SocialPostingError,
  withAccountLock
} from "./social-accounts.service";
import { buildCaption, captionPrices, clip, type CaptionProduct } from "./social-caption";
import { canServePublicMedia, pruneSocialImages, socialImageUrls } from "./social-media-files";
import { SOCIAL_PLATFORM_DEFINITIONS, type SocialPlatform } from "./social-platforms";
import {
  accountsWithUnfinishedPost,
  cancelPostRecord,
  claimPost,
  createPostRecords,
  failAbandonedPosts,
  findAccountsForPosting,
  findDuePostIds,
  findPostIds,
  finishPost,
  getProductForPosting,
  latestPublicProductId,
  listPostRecords,
  markAccountNeedsReconnect,
  requeuePostRecord,
  type ClaimedPost,
  type SocialPostRecord
} from "./social-posting.repository";
import { shareProductSchema, type ShareProductInput } from "./social-posting.schema";
import type { SocialPostStatus } from "./social-platforms";

/* Queueing ------------------------------------------------------------------ */

/**
 * Called once a product has been created. Never throws: the product is saved by
 * then, and a queue that failed to fill must not read as a product that failed.
 *
 * A draft is queued like any other. The runner leaves it alone until it is on
 * the storefront, so publishing it a week later posts it then.
 */
export async function queueNewProductPosts(input: {
  /** The accounts ticked on the product form. Omitted, the ones set to post on their own. */
  accountIds?: string[] | undefined;
  productId: string;
  storeId: string;
}) {
  try {
    const settings = await getSocialPostingSettings(input.storeId);

    if (!settings.enabled || !(await hasPlanFeature(input.storeId, "social_auto_post"))) {
      return 0;
    }

    const accounts = await findAccountsForPosting(
      input.storeId,
      input.accountIds ? { ids: input.accountIds } : { autoPost: true }
    );

    if (accounts.length === 0) {
      return 0;
    }

    const scheduledAt = new Date(Date.now() + settings.delayMinutes * 60_000);

    return await createPostRecords(
      accounts.map((account) => ({
        accountId: account.id,
        accountName: account.name,
        dedupeKey: `auto:${account.id}:${input.productId}`,
        platform: account.platform,
        productId: input.productId,
        scheduledAt,
        storeId: input.storeId,
        trigger: "AUTO" as const
      }))
    );
  } catch (error) {
    console.error("[social] a new product could not be queued:", error);

    return 0;
  }
}

/** The accounts the new-product form offers, or none when nothing would be posted anyway. */
export async function listSocialAccountsForNewProduct(storeId: string) {
  const [settings, entitled] = await Promise.all([
    getSocialPostingSettings(storeId),
    hasPlanFeature(storeId, "social_auto_post")
  ]);

  return settings.enabled && entitled ? listSocialAccounts(storeId) : [];
}

/** A person's own Share button. The caller checks the plan. */
export async function shareProduct(storeId: string, input: ShareProductInput) {
  const data = shareProductSchema.parse(input);

  if (!(await getProductForPosting(storeId, data.productId))) {
    throw new SocialPostingError(
      "Set the product to Active and Public first, so the link in the post opens."
    );
  }

  const [accounts, busy] = await Promise.all([
    findAccountsForPosting(storeId, { ids: data.accountIds }),
    accountsWithUnfinishedPost(storeId, data.productId)
  ]);
  const free = accounts.filter((account) => !busy.has(account.id));

  if (free.length === 0) {
    throw new SocialPostingError(
      accounts.length === 0
        ? "That account is no longer connected."
        : "This product is already on its way there."
    );
  }

  const ids = free.map(() => crypto.randomUUID());
  const scheduledAt = new Date();

  await createPostRecords(
    free.map((account, index) => ({
      accountId: account.id,
      accountName: account.name,
      caption: data.caption || null,
      id: ids[index]!,
      platform: account.platform,
      productId: data.productId,
      scheduledAt,
      storeId,
      trigger: "MANUAL" as const
    }))
  );

  return ids;
}

export async function retryPost(storeId: string, postId: string) {
  if (!(await requeuePostRecord(storeId, postId))) {
    throw new SocialPostingError("That post can no longer be retried.");
  }
}

export async function cancelPost(storeId: string, postId: string) {
  if (!(await cancelPostRecord(storeId, postId))) {
    throw new SocialPostingError("That post has already started.");
  }
}

/* Reading ------------------------------------------------------------------- */

export type SocialPostView = {
  accountName: string;
  canCancel: boolean;
  canRetry: boolean;
  error: string | null;
  id: string;
  permalink: string | null;
  platform: SocialPlatform;
  productId: string;
  productTitle: string;
  status: SocialPostStatus;
  /** True while the only thing it waits for is the product being published. */
  waitingForProduct: boolean;
  when: Date;
};

export async function listSocialPosts(storeId: string, take = 30, productId?: string) {
  return (await listPostRecords(storeId, take, productId)).map(toPostView);
}

function toPostView(post: SocialPostRecord): SocialPostView {
  return {
    accountName: post.accountName,
    canCancel: post.status === "QUEUED",
    canRetry: (post.status === "FAILED" || post.status === "CANCELLED") && post.accountId !== null,
    error: post.error,
    id: post.id,
    permalink: post.permalink,
    platform: post.platform,
    productId: post.product.id,
    productTitle: post.product.title,
    status: post.status,
    waitingForProduct:
      post.status === "QUEUED" &&
      !(post.product.status === "ACTIVE" && post.product.visibility === "PUBLIC"),
    when: post.publishedAt ?? (post.status === "QUEUED" ? post.scheduledAt : post.createdAt)
  };
}

type PostingStore = { currency: string; id: string; name: string; slug: string };

/** The newest product on the storefront, for the settings page's preview. */
export async function getCaptionPreviewProduct(store: PostingStore, hashtags: string) {
  const productId = await latestPublicProductId(store.id);
  const loaded = productId ? await loadProduct(store, productId, hashtags) : null;

  return loaded?.caption ?? null;
}

async function loadProduct(store: PostingStore, productId: string, hashtags: string) {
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

  const prices = captionPrices({
    compareAtPrice: product.compareAtPrice === null ? null : Number(product.compareAtPrice),
    currency: store.currency,
    price: Number(product.price),
    variantPrices: options.variants
      .filter((variant) => variant.status === "ACTIVE")
      .map((variant) => Number(variant.price))
  });
  const caption: CaptionProduct = {
    ...prices,
    description:
      productDescriptionText(product.shortDescription) ||
      productDescriptionText(product.description) ||
      "",
    hashtags,
    link: storefrontCanonicalUrl(storefront, `/products/${product.slug}`),
    store: store.name,
    title: product.title
  };

  return { caption, custom: content?.socialCaption ?? null, images: product.images };
}

/* Sending ------------------------------------------------------------------- */

const MAX_ATTEMPTS = 4;
/** Waits after the first, second and third failure. */
const RETRY_DELAYS_MS = [2 * 60_000, 10 * 60_000, 60 * 60_000];
/** Longer than any one post can take, with every request at its timeout. */
const ABANDONED_AFTER_MS = 15 * 60_000;
/** TikTok gives itself an hour to download the photos. */
const PROCESSING_LIMIT_MS = 2 * 60 * 60_000;
const PRUNE_EVERY_MS = 6 * 60 * 60_000;
const RUN_AT_ONCE = 4;

export type SocialSweepResult = { abandoned: number; attempted: number };

let prunedAt = 0;

/** The scheduler's half: whatever is due, across every store, until the budget is spent. */
export async function runDueSocialPosts({
  budgetMs
}: {
  budgetMs: number;
}): Promise<SocialSweepResult> {
  const started = Date.now();
  const abandoned = await failAbandonedPosts(
    new Date(started - ABANDONED_AFTER_MS),
    "The server restarted while posting, so this may already be posted. Check there before trying again."
  );
  const due = await findDuePostIds(new Date(), 50);
  let attempted = 0;

  const worker = async () => {
    for (let id = due.shift(); id && Date.now() - started < budgetMs; id = due.shift()) {
      attempted += 1;
      await runSocialPost(id);
    }
  };

  await Promise.all(Array.from({ length: RUN_AT_ONCE }, worker));

  if (Date.now() - started < budgetMs) {
    await renewDueAccounts(new Date());
  }

  if (started - prunedAt > PRUNE_EVERY_MS) {
    prunedAt = started;
    await pruneSocialImages();
  }

  return { abandoned, attempted };
}

/**
 * Sends posts a person just asked for, without waiting for the next tick. Runs
 * after the response, and follows a slow platform for a minute or so; past that
 * the scheduler picks it up.
 */
export async function runSocialPostsNow(storeId: string, postIds: string[]) {
  const ids = await findPostIds(storeId, postIds);

  await Promise.all(
    ids.map(async (id) => {
      for (let round = 0; round < 5; round += 1) {
        if ((await runSocialPost(id, 10_000)) !== "processing") {
          return;
        }

        await new Promise((resolve) => setTimeout(resolve, 12_000));
      }
    })
  );
}

/** Sends, or carries on sending, one post. Never throws: every end is written to the row. */
export async function runSocialPost(postId: string, recheckMs?: number) {
  const post = await claimPost(postId, new Date());

  if (!post) {
    return "skipped" as const;
  }

  try {
    if (!post.accountId) {
      throw new SocialApiError("permanent", "The account was disconnected.");
    }

    const outcome = await withAccountLock(post.accountId, () => send(post, post.accountId!));

    if (outcome === null) {
      // Unpublished, or signed out, between being found and being sent.
      await finishPost(post.id, {
        attempts: post.attempts,
        scheduledAt: new Date(Date.now() + 60_000),
        status: post.status
      });

      return "waiting" as const;
    }

    await recordOutcome(post, outcome, recheckMs);

    return outcome.kind;
  } catch (error) {
    await recordFailure(post, error);

    return "failed" as const;
  }
}

async function send(post: ClaimedPost, accountId: string): Promise<PublishOutcome | null> {
  const account = await accountForPosting(accountId);

  if (!account) {
    return null;
  }

  const publisher = SOCIAL_PUBLISHERS[account.platform];
  const target = {
    app: account.app,
    credentials: account.credentials,
    externalId: account.externalId,
    username: account.username
  };

  if (post.status === "PROCESSING" && publisher.resume) {
    return publisher.resume(target, (post.state ?? {}) as PublishState);
  }

  // Re-read on every send: a plan that lapsed since the post was queued no
  // longer includes it.
  if (!(await hasPlanFeature(post.store.id, "social_auto_post"))) {
    throw new SocialApiError(
      "permanent",
      "Your plan no longer includes Social Auto-Post. Upgrade, then retry."
    );
  }

  const content = await buildContent(post, account.platform);

  return content && publisher.publish(target, content);
}

/** The post as the product is now, not as it was when it was queued. */
async function buildContent(
  post: ClaimedPost,
  platform: SocialPlatform
): Promise<SocialPostContent | null> {
  const settings = await getSocialPostingSettings(post.store.id);
  const product = await loadProduct(post.store, post.productId, settings.hashtags);

  if (!product) {
    return null;
  }

  const rules = SOCIAL_PLATFORM_DEFINITIONS[platform];
  const photos = product.images.slice(0, rules.maxImages).map((image) => image.url);

  if (photos.length === 0 && rules.needsImage) {
    throw new SocialApiError(
      "permanent",
      `${rules.label} needs a photo. Add one to the product, then retry.`
    );
  }

  if (photos.length > 0 && !canServePublicMedia()) {
    throw new SocialApiError(
      "permanent",
      `${rules.label} downloads the photos from this server, which has no public https address. This only works on the live site.`
    );
  }

  const imageUrls = await socialImageUrls(post.store.id, photos);

  if (imageUrls.length === 0 && rules.needsImage) {
    throw new SocialApiError(
      "permanent",
      "The product's photos could not be read. Upload them again, then retry."
    );
  }

  return {
    altText: clip(product.caption.title, 200),
    caption: buildCaption({
      custom: post.caption ?? product.custom,
      platform,
      product: product.caption,
      template: settings.captionTemplate
    }),
    imageUrls,
    link: product.caption.link,
    title: product.caption.title
  };
}

async function recordOutcome(post: ClaimedPost, outcome: PublishOutcome, recheckMs?: number) {
  if (outcome.kind === "processing") {
    // A new attempt starts the clock again, whatever the last one left behind.
    const startedAt =
      (post.status === "PROCESSING" && Number((post.state as PublishState | null)?.startedAt)) ||
      Date.now();

    if (Date.now() - startedAt > PROCESSING_LIMIT_MS) {
      throw new SocialApiError("permanent", "The platform never finished processing the photos.");
    }

    await finishPost(post.id, {
      scheduledAt: new Date(Date.now() + (recheckMs ?? outcome.checkAfterMs)),
      state: { ...outcome.state, startedAt: String(startedAt) },
      status: "PROCESSING"
    });

    return;
  }

  try {
    await finishPost(post.id, {
      error: null,
      externalId: outcome.externalId || null,
      permalink: outcome.kind === "published" ? outcome.permalink : null,
      publishedAt: new Date(),
      status: outcome.kind === "published" ? "PUBLISHED" : "DRAFTED"
    });
  } catch (error) {
    // It is live. Reported as a failure it would be posted again, so the row is
    // left claimed for the abandoned check, whose message says to look first.
    console.error("[social] a sent post could not be recorded:", error);
  }
}

async function recordFailure(post: ClaimedPost, error: unknown) {
  const known = error instanceof SocialApiError;
  const message = known ? error.message : "Something went wrong on our side while posting.";

  if (!known) {
    console.error("[social] a post failed unexpectedly:", error);
  }

  try {
    if (known && error.kind === "auth" && post.accountId) {
      await markAccountNeedsReconnect(post.accountId, message);
    }

    // Counting this attempt, which `post` was read before.
    const attempts = post.attempts + (post.status === "QUEUED" ? 1 : 0);

    if (known && error.kind === "retry" && attempts < MAX_ATTEMPTS) {
      const delay = Math.max(error.retryAfterMs ?? 0, RETRY_DELAYS_MS[attempts - 1] ?? 60_000);

      // From the start, not from `state`: what it pointed at may be the problem.
      await finishPost(post.id, {
        error: message,
        scheduledAt: new Date(Date.now() + delay),
        status: "QUEUED"
      });

      return;
    }

    await finishPost(post.id, { error: message, status: "FAILED" });
  } catch (failure) {
    // The row stays claimed, and the next sweep's abandoned check finds it.
    console.error("[social] a failed post could not be recorded:", failure);
  }
}
