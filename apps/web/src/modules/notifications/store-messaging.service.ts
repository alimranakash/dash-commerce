import { prisma } from "@dash/db";
import { getModuleSettings } from "../settings/settings.service";

/**
 * When a store is allowed to text its customers.
 *
 * There is no per-store gateway and no per-store key: every message goes out
 * through the platform's one SMS account, and how many a store may send is set
 * by its plan. A seller decides *when* messages are sent — never *how many*, and
 * never *through what*.
 *
 * The master switch sits above every use on purpose. A seller who wants to stop
 * all texting for a day should not have to remember which individual toggles
 * they had on.
 */

export type StoreMessagingView = {
  checkoutOtpEnabled: boolean;
  orderConfirmEnabled: boolean;
  orderCustomEnabled: boolean;
  /** Empty rather than null, because this is what a form field is populated with. */
  orderCustomMessage: string;
  saleCompleteEnabled: boolean;
  /** Empty when the built-in receipt is sent. */
  saleCompleteMessage: string;
  salePaymentEnabled: boolean;
  smsEnabled: boolean;
};

export async function getStoreMessagingView(storeId: string): Promise<StoreMessagingView> {
  const record = await prisma.storeMessagingSetting.findUnique({ where: { storeId } });

  return {
    checkoutOtpEnabled: record?.checkoutOtpEnabled ?? (await legacyCheckoutOtpFlag(storeId)),
    orderConfirmEnabled: record?.orderConfirmEnabled ?? false,
    orderCustomEnabled: record?.orderCustomEnabled ?? false,
    orderCustomMessage: record?.orderCustomMessage ?? "",
    saleCompleteEnabled: record?.saleCompleteEnabled ?? false,
    saleCompleteMessage: record?.saleCompleteMessage ?? "",
    salePaymentEnabled: record?.salePaymentEnabled ?? false,
    smsEnabled: record?.smsEnabled ?? false
  };
}

export async function saveStoreMessagingSettings(
  storeId: string,
  input: {
    checkoutOtpEnabled: boolean;
    orderConfirmEnabled: boolean;
    orderCustomEnabled: boolean;
    orderCustomMessage: string | null;
    saleCompleteEnabled: boolean;
    saleCompleteMessage: string | null;
    salePaymentEnabled: boolean;
    smsEnabled: boolean;
  }
) {
  return prisma.storeMessagingSetting.upsert({
    create: { ...input, storeId },
    update: input,
    where: { storeId }
  });
}

/**
 * The seller's own order text, or null when nothing should be sent.
 *
 * Blank copy counts as nothing to send: a seller who ticks the box and saves
 * before writing anything gets silence, not an empty text on every order.
 */
export async function getStoreCustomOrderSms(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { orderCustomEnabled: true, orderCustomMessage: true, smsEnabled: true },
    where: { storeId }
  });

  if (!record?.smsEnabled || !record.orderCustomEnabled) {
    return null;
  }

  return record.orderCustomMessage?.trim() || null;
}

export async function isStoreOrderConfirmSmsEnabled(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { orderConfirmEnabled: true, smsEnabled: true },
    where: { storeId }
  });

  return Boolean(record?.smsEnabled && record.orderConfirmEnabled);
}

/**
 * The counter-sale texts, each already under the master switch: off there
 * means off here, whatever the seller left ticked below it.
 */
export async function getStoreSaleSmsSwitches(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { saleCompleteEnabled: true, salePaymentEnabled: true, smsEnabled: true },
    where: { storeId }
  });

  return {
    complete: Boolean(record?.smsEnabled && record.saleCompleteEnabled),
    payment: Boolean(record?.smsEnabled && record.salePaymentEnabled)
  };
}

/** The seller's own sale receipt, or null for the built-in one. */
export async function getStoreSaleCompleteMessage(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { saleCompleteMessage: true },
    where: { storeId }
  });

  return record?.saleCompleteMessage?.trim() || null;
}

/**
 * The master switch alone. SMS automations read it before every run: they send
 * on their own with nobody watching, so "SMS is off" has to stop them.
 */
export async function isStoreSmsEnabled(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { smsEnabled: true },
    where: { storeId }
  });

  return Boolean(record?.smsEnabled);
}

export async function isStoreCheckoutOtpEnabled(storeId: string) {
  const record = await prisma.storeMessagingSetting.findUnique({
    select: { checkoutOtpEnabled: true, smsEnabled: true },
    where: { storeId }
  });

  return Boolean(record?.smsEnabled && record.checkoutOtpEnabled);
}

/**
 * The checkout-OTP switch used to live in `moduleSettings.verification`. A store
 * that turned it on there keeps it when this row is first written, rather than
 * silently reverting to off.
 */
async function legacyCheckoutOtpFlag(storeId: string) {
  const settings = await getModuleSettings(storeId).catch(() => null);

  return settings?.verification.requirePhoneOtpForCod ?? false;
}
