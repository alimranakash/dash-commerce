import { hasPlanFeature } from "../billing/subscription-limits";
import { publicProductWhere } from "../storefront/resolver";
import {
  buildSalesNotificationEvents,
  newestFirst,
  salePurchasedAt,
  type NotificationPurchase
} from "./sales-notifications.events";
import {
  countSalesNotificationCandidates,
  countSalesNotificationSales,
  getSalesNotificationSettingRecord,
  listSalesNotificationCandidates,
  listSalesNotificationSales,
  upsertSalesNotificationSettingRecord,
  type SalesNotificationSettingRecord
} from "./sales-notifications.repository";
import {
  SALES_NOTIFICATION_DEFAULTS,
  SALES_NOTIFICATION_NAME_DISPLAYS,
  SALES_NOTIFICATION_ORDER_STATUSES,
  SALES_NOTIFICATION_POSITIONS,
  salesNotificationSettingsSchema,
  type SalesNotificationEvent,
  type SalesNotificationNameDisplay,
  type SalesNotificationOrderStatus,
  type SalesNotificationPosition,
  type SalesNotificationSettings,
  type SalesNotificationSettingsInput
} from "./sales-notifications.schema";

/**
 * Sales Notifications: settings, entitlement, and the reads whose rows
 * `sales-notifications.events.ts` turns into sentences a stranger may read.
 *
 * The redaction happens on the server rather than in the component. An `Order` carries a full name, a phone number, an email and a street
 * address, and the card needs two words of that. Deciding here means the browser
 * is never sent the rest — a customer's phone number cannot leak through a
 * storefront widget by way of a prop nobody looked at.
 *
 * The plan key is `sales_notifications`, and it is checked in the *action* that
 * switches the widget on. `getSalesNotificationCapability` below is the display
 * half; it is also read by the storefront dock, because a shop whose plan has
 * lapsed must stop showing the widget rather than keep the last state it saved.
 */

/** The store's standing with this feature, as both surfaces need to state it. */
export type SalesNotificationCapability = {
  /** Orders in the lookback window that could produce a card today; 0 when orders are off. */
  eligibleOrders: number;
  /** The same for completed counter sales. */
  eligibleSales: number;
  /** The seller's switch. */
  enabled: boolean;
  /** The plan. */
  entitled: boolean;
  /** Both of the above, which is the only thing that puts a card on a page. */
  live: boolean;
};

export async function getSalesNotificationSettings(
  storeId: string
): Promise<SalesNotificationSettings> {
  const record = await getSalesNotificationSettingRecord(storeId);

  return record ? fromRecord(record) : { ...SALES_NOTIFICATION_DEFAULTS };
}

export async function saveSalesNotificationSettings(
  storeId: string,
  input: SalesNotificationSettingsInput
): Promise<SalesNotificationSettings> {
  const parsed = salesNotificationSettingsSchema.parse(input);

  await upsertSalesNotificationSettingRecord(storeId, {
    ...parsed,
    // The column is TEXT; the setting is a list. Joined in the one place that
    // knows both shapes, so neither the repository nor the form has to.
    orderStatuses: parsed.orderStatuses.join(",")
  });

  return parsed;
}

export async function getSalesNotificationCapability(
  storeId: string,
  known?: SalesNotificationSettings
): Promise<SalesNotificationCapability> {
  const settings = known ?? (await getSalesNotificationSettings(storeId));
  const window = {
    requirePublicProduct: settings.requirePublicProduct,
    since: lookbackStart(settings.lookbackDays),
    storeId
  };
  const [entitled, eligibleOrders, eligibleSales] = await Promise.all([
    hasPlanFeature(storeId, "sales_notifications"),
    settings.includeOrders
      ? countSalesNotificationCandidates({ ...window, orderStatuses: settings.orderStatuses })
      : 0,
    settings.includeSales ? countSalesNotificationSales(window) : 0
  ]);

  return {
    eligibleOrders,
    eligibleSales,
    enabled: settings.enabled,
    entitled,
    live: settings.enabled && entitled
  };
}

/**
 * The cards this shop would show right now.
 *
 * One per order or sale — a shopper does not need to be told three times that
 * one person bought three things — newest first across both, and never more than
 * the seller's own session cap, because sending more than the widget can display
 * is only a way to put extra customer data in the page source.
 *
 * Called from the storefront layout, so it runs on every page of a shop that has
 * the widget on: at most one indexed query with a `take` per source.
 */
export async function getSalesNotificationFeed(input: {
  basePath: string;
  settings: SalesNotificationSettings;
  storeId: string;
}): Promise<SalesNotificationEvent[]> {
  const purchases = await listPurchases({
    includeOrders: input.settings.includeOrders,
    includeSales: input.settings.includeSales,
    limit: input.settings.maxPerSession,
    orderStatuses: input.settings.orderStatuses,
    requirePublicProduct: input.settings.requirePublicProduct,
    since: lookbackStart(input.settings.lookbackDays),
    storeId: input.storeId
  });

  return buildSalesNotificationEvents({
    basePath: input.basePath,
    purchases,
    settings: input.settings
  });
}

/**
 * The most recent real purchase, unredacted, for the dashboard's live preview.
 *
 * Deliberately *not* the storefront shape: the seller is shown their own
 * customer's actual name and town, and the preview applies the redaction in the
 * browser as they change the setting — which is the only way a privacy control
 * can be understood before it is published rather than after. This is data the
 * seller can already read on the orders and sales pages; nothing here reaches a
 * shopper.
 *
 * A fixed 90-day window rather than the seller's own: a shop that has just
 * narrowed the window to three days still deserves to see what the card looks
 * like, and the panel says separately how many purchases actually qualify.
 */
export async function getSalesNotificationPreviewSample(storeId: string) {
  // Both sources, every status and no product requirement, whatever the seller
  // has chosen: this is the card's *appearance*, and a shop whose only orders
  // are pending still has to be able to see what its own notification looks like
  // before deciding to publish one.
  const purchases = await listPurchases({
    includeOrders: true,
    includeSales: true,
    limit: 1,
    orderStatuses: [...SALES_NOTIFICATION_ORDER_STATUSES],
    requirePublicProduct: false,
    since: lookbackStart(90),
    storeId
  });
  const purchase = newestFirst(purchases)[0];

  if (!purchase) {
    return null;
  }

  return {
    city: purchase.city,
    customerName: purchase.buyerName,
    district: purchase.district,
    imageUrl: purchase.product?.imageUrl ?? purchase.sold.imageUrl,
    productTitle: purchase.product?.title ?? purchase.sold.title,
    purchasedAt: purchase.purchasedAt.toISOString()
  };
}

/** The qualifying orders and sales, each reduced to one unredacted purchase. */
async function listPurchases(input: {
  includeOrders: boolean;
  includeSales: boolean;
  limit: number;
  orderStatuses: SalesNotificationOrderStatus[];
  requirePublicProduct: boolean;
  since: Date;
  storeId: string;
}): Promise<NotificationPurchase[]> {
  const { limit, orderStatuses, requirePublicProduct, since, storeId } = input;
  const [orderItems, sales] = await Promise.all([
    input.includeOrders
      ? listSalesNotificationCandidates({
          limit,
          orderStatuses,
          requirePublicProduct,
          since,
          storeId
        })
      : [],
    input.includeSales
      ? listSalesNotificationSales({ limit, requirePublicProduct, since, storeId })
      : []
  ]);

  // The one definition of "a shopper may see this product", read as a predicate
  // rather than as a `where`. Derived from `publicProductWhere` itself so the
  // two cannot drift: the query narrows by it when the seller asked for that,
  // and this decides what a card may say when they did not.
  const publicProduct = publicProductWhere(storeId);
  const toProduct = (product: CandidateProduct | null) =>
    product
      ? {
          imageUrl: product.images[0]?.url ?? null,
          isPublic:
            product.status === publicProduct.status &&
            product.visibility === publicProduct.visibility,
          slug: product.slug,
          title: product.title
        }
      : null;

  const purchases: NotificationPurchase[] = [];
  const seenOrders = new Set<string>();

  for (const row of orderItems) {
    if (seenOrders.has(row.order.id)) {
      continue;
    }

    seenOrders.add(row.order.id);
    purchases.push({
      buyerName: row.order.customerName,
      city: row.order.shippingCity,
      district: row.order.shippingDistrict,
      id: row.order.id,
      product: toProduct(row.product),
      purchasedAt: row.order.createdAt,
      sold: { imageUrl: row.imageUrl, title: row.title }
    });
  }

  for (const sale of sales) {
    const items = sale.items.map((item) => ({
      product: toProduct(item.product),
      title: item.productName
    }));
    // The line a shopper can open, when the sale has one.
    const item = items.find((entry) => entry.product?.isPublic) ?? items[0];

    if (!item) {
      continue;
    }

    const address = sale.customer?.addresses[0];

    purchases.push({
      buyerName: sale.customer?.name ?? null,
      city: address?.city ?? null,
      district: address?.district ?? null,
      id: sale.id,
      product: item.product,
      purchasedAt: salePurchasedAt(sale, sale.store.timezone),
      // A sale line keeps no photo of its own.
      sold: { imageUrl: null, title: item.title }
    });
  }

  return purchases;
}

type CandidateProduct = {
  images: Array<{ url: string }>;
  slug: string;
  status: string;
  title: string;
  visibility: string;
};

/** The oldest a purchase may be and still be worth announcing. */
function lookbackStart(lookbackDays: number) {
  const days = Number.isFinite(lookbackDays) ? Math.max(1, Math.min(90, lookbackDays)) : 14;

  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/**
 * A stored row, narrowed back to the union types.
 *
 * `nameDisplay` and `position` are TEXT in the database — the runtime DDL has to
 * be idempotent and `CREATE TYPE` is not, the same reason `ProductTaxonomy.type`
 * is text — so a value written by a newer deploy, or by hand, is replaced with
 * the default here rather than reaching a component that switches on it.
 */
function fromRecord(record: SalesNotificationSettingRecord): SalesNotificationSettings {
  return {
    displaySeconds: clamp(record.displaySeconds, 3, 30, SALES_NOTIFICATION_DEFAULTS.displaySeconds),
    enabled: record.enabled,
    gapSeconds: clamp(record.gapSeconds, 5, 300, SALES_NOTIFICATION_DEFAULTS.gapSeconds),
    includeOrders: record.includeOrders,
    includeSales: record.includeSales,
    initialDelaySeconds: clamp(
      record.initialDelaySeconds,
      0,
      120,
      SALES_NOTIFICATION_DEFAULTS.initialDelaySeconds
    ),
    lookbackDays: clamp(record.lookbackDays, 1, 90, SALES_NOTIFICATION_DEFAULTS.lookbackDays),
    loopFeed: record.loopFeed,
    maxPerSession: clamp(record.maxPerSession, 1, 30, SALES_NOTIFICATION_DEFAULTS.maxPerSession),
    nameDisplay: isNameDisplay(record.nameDisplay)
      ? record.nameDisplay
      : SALES_NOTIFICATION_DEFAULTS.nameDisplay,
    orderStatuses: parseOrderStatuses(record.orderStatuses),
    position: isPosition(record.position) ? record.position : SALES_NOTIFICATION_DEFAULTS.position,
    requirePublicProduct: record.requirePublicProduct,
    showLocation: record.showLocation,
    showOnMobile: record.showOnMobile,
    showProductImage: record.showProductImage,
    showTimeAgo: record.showTimeAgo
  };
}

function clamp(value: number, min: number, max: number, fallback: number) {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * The stored comma-separated status list, back to a checked union.
 *
 * An empty or unreadable column falls back to **every** status rather than to
 * none. Reading a broken row as "show nothing" would switch a seller's widget
 * off without telling them; reading it as "show everything" is the state the
 * dashboard already presents as the default, and one they can see and change.
 */
function parseOrderStatuses(value: string): SalesNotificationOrderStatus[] {
  const parsed = String(value ?? "")
    .split(",")
    .map((entry) => entry.trim().toUpperCase())
    .filter(isOrderStatus);

  return parsed.length > 0 ? [...new Set(parsed)] : [...SALES_NOTIFICATION_DEFAULTS.orderStatuses];
}

function isOrderStatus(value: string): value is SalesNotificationOrderStatus {
  return (SALES_NOTIFICATION_ORDER_STATUSES as readonly string[]).includes(value);
}

function isNameDisplay(value: string): value is SalesNotificationNameDisplay {
  return (SALES_NOTIFICATION_NAME_DISPLAYS as readonly string[]).includes(value);
}

function isPosition(value: string): value is SalesNotificationPosition {
  return (SALES_NOTIFICATION_POSITIONS as readonly string[]).includes(value);
}
