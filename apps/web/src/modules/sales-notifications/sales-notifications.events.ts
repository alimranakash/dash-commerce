import { zonedDayStart } from "../analytics/dashboard-revenue";
import {
  dailyReportClock,
  reportDayInTimeZone,
  saleDateWindow,
  saleDayOf
} from "../sales/sale-daily-report";
import { redactBuyerName, resolveLocation } from "./sales-notifications.redact";
import type {
  SalesNotificationEvent,
  SalesNotificationSettings
} from "./sales-notifications.schema";

/*
 * From the two places a shop sells — storefront orders and the sales staff
 * record on the Sales page — to one list of cards. Both become a
 * `NotificationPurchase` first, so there is one rule for what a card may say
 * and neither source can skip the redaction.
 *
 * Pure, so `npm run verify:sales-notifications` can drive it without a database.
 */

/** One purchase, still unredacted. Never sent to a storefront as it is. */
export type NotificationPurchase = {
  /** Null for a walk-in sale, which names nobody. */
  buyerName: string | null;
  city: string | null;
  district: string | null;
  id: string;
  product: {
    imageUrl: string | null;
    isPublic: boolean;
    slug: string;
    title: string;
  } | null;
  purchasedAt: Date;
  /** What the line recorded when it was sold, for a product no longer public. */
  sold: { imageUrl: string | null; title: string };
};

/** Newest first, from either source, and never more than one session can show. */
export function buildSalesNotificationEvents(input: {
  basePath: string;
  purchases: NotificationPurchase[];
  settings: Pick<
    SalesNotificationSettings,
    "maxPerSession" | "nameDisplay" | "showLocation" | "showProductImage"
  >;
}): SalesNotificationEvent[] {
  const { basePath, settings } = input;

  return newestFirst(input.purchases)
    .slice(0, settings.maxPerSession)
    .map((purchase) => {
      // A product a shopper can still open is **re-read**: what the line stored
      // is a snapshot of the moment of sale, so a renamed or re-photographed
      // product would otherwise advertise itself under an old name and send the
      // shopper to a page that says something else.
      //
      // One that has been hidden, drafted or deleted keeps that snapshot and
      // gets **no link**. The purchase still happened — that is what the card
      // claims — but there is nowhere honest to send anyone, and re-reading a
      // hidden product would publish something the seller unpublished.
      const product = purchase.product?.isPublic ? purchase.product : null;

      return {
        buyer: redactBuyerName(purchase.buyerName, settings.nameDisplay),
        href: product ? `${basePath}/products/${product.slug}` : null,
        id: purchase.id,
        imageUrl: settings.showProductImage ? (product?.imageUrl ?? purchase.sold.imageUrl) : null,
        location: settings.showLocation ? resolveLocation(purchase.city, purchase.district) : null,
        productTitle: product ? product.title : purchase.sold.title,
        purchasedAt: purchase.purchasedAt.toISOString()
      };
    });
}

export function newestFirst(purchases: NotificationPurchase[]) {
  return [...purchases].sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime());
}

/**
 * When a counter sale happened, for "20 mins ago".
 *
 * `saleDate` is a day with no time, and `completedAt` is when staff pressed
 * Save. On the sale's own day the second is the better answer. A sale entered
 * late is dated to the start of the day it was made instead, so last week's
 * paper receipts typed in this morning read "7 days ago" and never "just now".
 */
export function salePurchasedAt(
  sale: { completedAt: Date | null; createdAt: Date; saleDate: Date },
  storeTimeZone: string | null | undefined
) {
  const recordedAt = sale.completedAt ?? sale.createdAt;
  const { timeZone } = dailyReportClock(storeTimeZone);
  const saleDay = saleDayOf(sale.saleDate);

  return saleDay < reportDayInTimeZone(recordedAt, timeZone)
    ? zonedDayStart(saleDay, timeZone)
    : recordedAt;
}

/**
 * The counter sales a card may be drawn from: completed ones only. A draft is
 * not sold yet, and a void or a wholly returned sale has been undone.
 *
 * Recent by both clocks. The recorded time alone would let an old sale entered
 * today through; the sale's day alone is too coarse for "the last 24 hours".
 * The feed and the dashboard's count both use this, so they cannot disagree.
 */
export function notificationSaleWhere(storeId: string, since: Date) {
  return {
    OR: [{ completedAt: { gte: since } }, { completedAt: null, createdAt: { gte: since } }],
    saleDate: { gte: saleDateWindow(since.toISOString().slice(0, 10)).gte },
    status: "COMPLETED" as const,
    storeId
  };
}
