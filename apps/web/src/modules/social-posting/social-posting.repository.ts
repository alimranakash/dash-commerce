import { prisma, type Prisma } from "@dash/db";
import { publicProductWhere } from "../storefront/resolver";
import { REEL_MAX_PHOTOS } from "./reels/reel-plan";
import type { SocialPostingSettings } from "./social-posting.schema";
import { UNFINISHED_POST_STATUSES, type SocialPlatform } from "./social-platforms";

/** The only place this module touches the database. Every store-side read and write is scoped by `storeId`. */

const unfinished = { in: [...UNFINISHED_POST_STATUSES] };

/* Apps: a store's own, and one per platform for every store without its own ---- */

export async function getStoreAppRecord(storeId: string, provider: string) {
  return prisma.storeSocialApp.findUnique({
    where: { storeId_provider: { provider, storeId } }
  });
}

export async function listStoreAppRecords(storeId: string) {
  return prisma.storeSocialApp.findMany({ where: { storeId } });
}

export type AppWrite = { appId: string; appSecret: string; loginConfigId: string | null };

export async function saveStoreAppRecord(
  storeId: string,
  provider: string,
  data: AppWrite,
  /** Platforms whose accounts were signed in through another app until now. */
  signedOut: SocialPlatform[]
) {
  await prisma.$transaction([
    prisma.storeSocialApp.upsert({
      create: { ...data, provider, storeId },
      update: data,
      where: { storeId_provider: { provider, storeId } }
    }),
    signOutAccounts({ platform: { in: signedOut }, storeId })
  ]);
}

export async function deleteStoreAppRecord(
  storeId: string,
  provider: string,
  signedOut: SocialPlatform[]
) {
  await prisma.$transaction([
    prisma.storeSocialApp.deleteMany({ where: { provider, storeId } }),
    signOutAccounts({ platform: { in: signedOut }, storeId })
  ]);
}

export async function getAppRecord(provider: string) {
  return prisma.socialApp.findUnique({ where: { provider } });
}

export async function listAppRecords() {
  return prisma.socialApp.findMany();
}

export async function saveAppRecord(
  provider: string,
  data: AppWrite,
  /** Platforms whose accounts were signed in through an app this one replaces. */
  signedOut: SocialPlatform[]
) {
  await prisma.$transaction([
    prisma.socialApp.upsert({ create: { ...data, provider }, update: data, where: { provider } }),
    signOutAccounts(usingPlatformApp(provider, signedOut))
  ]);
}

export async function deleteAppRecord(provider: string, signedOut: SocialPlatform[]) {
  await prisma.$transaction([
    prisma.socialApp.deleteMany({ where: { provider } }),
    signOutAccounts(usingPlatformApp(provider, signedOut))
  ]);
}

/** A token works only with the app it was issued to, so these need a new sign-in. */
function signOutAccounts(where: Prisma.SocialAccountWhereInput) {
  return prisma.socialAccount.updateMany({
    data: { status: "NEEDS_RECONNECT", statusNote: "Please connect this account again." },
    where
  });
}

/** A store with an app of its own is untouched by what happens to the platform's. */
function usingPlatformApp(provider: string, platforms: SocialPlatform[]) {
  return { platform: { in: platforms }, store: { socialApps: { none: { provider } } } };
}

/* Settings ----------------------------------------------------------------- */

export async function getSettingRecord(storeId: string) {
  return prisma.storeSocialPostingSetting.findUnique({
    select: {
      captionTemplate: true,
      delayMinutes: true,
      enabled: true,
      hashtags: true,
      postAs: true,
      reelMusic: true,
      reelMusicFile: true,
      reelMusicName: true
    },
    where: { storeId }
  });
}

export async function saveSettingRecord(storeId: string, data: SocialPostingSettings) {
  await prisma.storeSocialPostingSetting.upsert({
    create: { ...data, storeId },
    update: data,
    where: { storeId }
  });
}

/* Accounts ----------------------------------------------------------------- */

/** Everything about an account except its tokens, which no page has a use for. */
const accountView = {
  autoPost: true,
  avatarUrl: true,
  id: true,
  name: true,
  platform: true,
  status: true,
  statusNote: true,
  username: true
} as const satisfies Prisma.SocialAccountSelect;

export async function listAccountRecords(storeId: string) {
  return prisma.socialAccount.findMany({
    orderBy: [{ platform: "asc" }, { createdAt: "asc" }],
    select: { ...accountView, externalId: true },
    where: { storeId }
  });
}

export async function findAccountsForPosting(
  storeId: string,
  filter: { autoPost: true } | { ids: string[] }
) {
  return prisma.socialAccount.findMany({
    select: { id: true, name: true, platform: true },
    where: {
      storeId,
      ...("ids" in filter ? { id: { in: filter.ids } } : { autoPost: true })
    }
  });
}

export type AccountWrite = {
  avatarUrl: string | null;
  connectionKey: string;
  credentials: string;
  externalId: string;
  name: string;
  platform: SocialPlatform;
  refreshDueAt: Date | null;
  tokenExpiresAt: Date | null;
  username: string | null;
};

/**
 * Connects accounts, or reconnects ones already here: the same page keeps its
 * row, and with it its switch and whatever was waiting to be posted.
 */
export async function connectAccountRecords(storeId: string, accounts: AccountWrite[]) {
  await prisma.$transaction(async (tx) => {
    for (const { externalId, platform, ...data } of accounts) {
      const fresh = { ...data, status: "CONNECTED" as const, statusNote: null };

      await tx.socialAccount.upsert({
        create: { ...fresh, externalId, platform, storeId },
        update: fresh,
        where: { storeId_platform_externalId: { externalId, platform, storeId } }
      });
      // Others under the same sign-in had their tokens replaced by this one.
      await tx.socialAccount.updateMany({
        data: {
          credentials: data.credentials,
          refreshDueAt: data.refreshDueAt,
          status: "CONNECTED",
          statusNote: null,
          tokenExpiresAt: data.tokenExpiresAt
        },
        where: { connectionKey: data.connectionKey, platform, storeId }
      });
    }
  });
}

export async function setAccountAutoPost(storeId: string, accountId: string, autoPost: boolean) {
  const result = await prisma.socialAccount.updateMany({
    data: { autoPost },
    where: { id: accountId, storeId }
  });

  return result.count === 1;
}

/** The tokens go with the row. Posts already made keep their history under its name. */
export async function deleteAccountRecord(storeId: string, accountId: string) {
  const [, deleted] = await prisma.$transaction([
    prisma.socialPost.updateMany({
      data: { error: "The account was disconnected.", status: "CANCELLED" },
      where: { accountId, status: { in: ["QUEUED", "PROCESSING"] }, storeId }
    }),
    prisma.socialAccount.deleteMany({ where: { id: accountId, storeId } })
  ]);

  return deleted.count === 1;
}

export async function getAccountWithCredentials(accountId: string) {
  return prisma.socialAccount.findUnique({ where: { id: accountId } });
}

export async function saveRenewedCredentials(
  account: { connectionKey: string; platform: SocialPlatform; storeId: string },
  data: { credentials: string; refreshDueAt: Date | null; tokenExpiresAt: Date | null }
) {
  await prisma.socialAccount.updateMany({
    data,
    where: {
      connectionKey: account.connectionKey,
      platform: account.platform,
      storeId: account.storeId
    }
  });
}

export async function markAccountNeedsReconnect(accountId: string, note: string) {
  await prisma.socialAccount.updateMany({
    data: { status: "NEEDS_RECONNECT", statusNote: note },
    where: { id: accountId }
  });
}

export async function findAccountsDueForRenewal(now: Date, take: number) {
  return prisma.socialAccount.findMany({
    orderBy: { refreshDueAt: "asc" },
    select: { id: true },
    take,
    where: { refreshDueAt: { lte: now }, status: "CONNECTED" }
  });
}

export async function postponeRenewal(accountId: string, refreshDueAt: Date) {
  await prisma.socialAccount.updateMany({ data: { refreshDueAt }, where: { id: accountId } });
}

/* Sign-ins waiting for a choice --------------------------------------------- */

export async function createConnectSession(input: {
  expiresAt: Date;
  payload: string;
  storeId: string;
  userId: string;
}) {
  await prisma.socialConnectSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });

  return prisma.socialConnectSession.create({ data: input, select: { id: true } });
}

/** The person who signed in, in the store they signed in for, and nobody else. */
export async function findConnectSession(input: { id: string; storeId: string; userId: string }) {
  return prisma.socialConnectSession.findFirst({
    select: { payload: true },
    where: { ...input, expiresAt: { gt: new Date() } }
  });
}

export async function deleteConnectSession(storeId: string, id: string) {
  await prisma.socialConnectSession.deleteMany({ where: { id, storeId } });
}

/* Posts -------------------------------------------------------------------- */

export async function createPostRecords(posts: Prisma.SocialPostCreateManyInput[]) {
  // A duplicate `dedupeKey` is a product already queued for that account.
  return (await prisma.socialPost.createMany({ data: posts, skipDuplicates: true })).count;
}

export async function findPostIds(storeId: string, ids: string[]) {
  return (
    await prisma.socialPost.findMany({ select: { id: true }, where: { id: { in: ids }, storeId } })
  ).map((post) => post.id);
}

/** What is still on its way for a product, as `<accountId>:<format>`. */
export async function unfinishedPosts(storeId: string, productId: string) {
  const posts = await prisma.socialPost.findMany({
    select: { accountId: true, format: true },
    where: { productId, status: unfinished, storeId }
  });

  return new Set(posts.map((post) => `${post.accountId}:${post.format}`));
}

const postView = {
  accountId: true,
  accountName: true,
  createdAt: true,
  error: true,
  format: true,
  id: true,
  permalink: true,
  platform: true,
  product: { select: { id: true, status: true, title: true, visibility: true } },
  publishedAt: true,
  scheduledAt: true,
  status: true
} as const satisfies Prisma.SocialPostSelect;

export type SocialPostRecord = Prisma.SocialPostGetPayload<{ select: typeof postView }>;

export async function listPostRecords(storeId: string, take: number, productId?: string) {
  return prisma.socialPost.findMany({
    orderBy: { createdAt: "desc" },
    select: postView,
    take,
    where: { storeId, ...(productId ? { productId } : {}) }
  });
}

export async function cancelPostRecord(storeId: string, postId: string) {
  const result = await prisma.socialPost.updateMany({
    data: { error: null, status: "CANCELLED" },
    where: { id: postId, status: "QUEUED", storeId }
  });

  return result.count === 1;
}

/** Switching auto-posting off stops what it had queued, not what a person shared. */
export async function cancelQueuedAutoPosts(storeId: string, accountId?: string) {
  await prisma.socialPost.updateMany({
    data: { error: "Auto-posting was switched off.", status: "CANCELLED" },
    where: { status: "QUEUED", storeId, trigger: "AUTO", ...(accountId ? { accountId } : {}) }
  });
}

/** Becomes a person's request, so the master switch no longer decides whether it goes. */
export async function requeuePostRecord(storeId: string, postId: string) {
  const result = await prisma.socialPost.updateMany({
    data: {
      attempts: 0,
      claimedAt: null,
      error: null,
      scheduledAt: new Date(),
      status: "QUEUED",
      trigger: "MANUAL"
    },
    where: {
      accountId: { not: null },
      id: postId,
      status: { in: ["FAILED", "CANCELLED"] },
      storeId
    }
  });

  return result.count === 1;
}

/* The runner's side: across every store ------------------------------------- */

/**
 * The next post for each account, one at most, so a shop that adds fifty
 * products reaches its followers as fifty minutes of posts and not a burst.
 *
 * A queued post waits here, with no other bookkeeping, until its product is
 * ACTIVE and PUBLIC. That is the whole of "a draft is posted when published".
 */
export async function findDuePostIds(now: Date, take: number) {
  const posts = await prisma.socialPost.findMany({
    distinct: ["accountId"],
    orderBy: { scheduledAt: "asc" },
    select: { id: true },
    take,
    where: {
      account: { status: "CONNECTED" },
      scheduledAt: { lte: now },
      OR: [
        { status: "PROCESSING" },
        {
          product: { status: "ACTIVE", visibility: "PUBLIC" },
          status: "QUEUED",
          OR: [{ trigger: "MANUAL" }, { store: { socialPostingSetting: { enabled: true } } }]
        }
      ]
    }
  });

  return posts.map((post) => post.id);
}

/**
 * Takes one post for this runner. The status it was read with is in the
 * update's own condition, so two runners cannot both take it.
 */
export async function claimPost(postId: string, now: Date) {
  const post = await prisma.socialPost.findUnique({
    select: {
      accountId: true,
      attempts: true,
      caption: true,
      createdAt: true,
      format: true,
      id: true,
      productId: true,
      state: true,
      status: true,
      store: { select: { currency: true, id: true, name: true, slug: true } }
    },
    where: { id: postId }
  });

  if (!post || (post.status !== "QUEUED" && post.status !== "PROCESSING")) {
    return null;
  }

  const claimed = await prisma.socialPost.updateMany({
    data: {
      claimedAt: now,
      status: "PUBLISHING",
      ...(post.status === "QUEUED" ? { attempts: { increment: 1 } } : {})
    },
    where: { id: postId, scheduledAt: { lte: now }, status: post.status }
  });

  return claimed.count === 1 ? post : null;
}

export type ClaimedPost = NonNullable<Awaited<ReturnType<typeof claimPost>>>;

/** Writes what came of a claimed post, and only while it is still claimed. */
export async function finishPost(postId: string, data: Prisma.SocialPostUncheckedUpdateManyInput) {
  await prisma.socialPost.updateMany({
    data: { ...data, claimedAt: null },
    where: { id: postId, status: "PUBLISHING" }
  });
}

/** Posts whose server stopped between claiming them and writing the result. */
export async function failAbandonedPosts(claimedBefore: Date, error: string) {
  const result = await prisma.socialPost.updateMany({
    data: { claimedAt: null, error, status: "FAILED" },
    where: { claimedAt: { lt: claimedBefore }, status: "PUBLISHING" }
  });

  return result.count;
}

export async function getProductForPosting(storeId: string, productId: string) {
  return prisma.product.findFirst({
    select: {
      compareAtPrice: true,
      description: true,
      images: { orderBy: { position: "asc" }, select: { url: true }, take: REEL_MAX_PHOTOS },
      price: true,
      shortDescription: true,
      slug: true,
      title: true
    },
    where: { ...publicProductWhere(storeId), id: productId }
  });
}

export async function latestPublicProductId(storeId: string) {
  const product = await prisma.product.findFirst({
    orderBy: { createdAt: "desc" },
    select: { id: true },
    where: publicProductWhere(storeId)
  });

  return product?.id ?? null;
}
