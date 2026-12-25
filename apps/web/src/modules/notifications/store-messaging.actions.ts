"use server";

import { revalidatePath } from "next/cache";
import { normalizeBangladeshPhone } from "../courier/courier-phone";
import type { PlanFeatureKey } from "../billing/plan-features";
import { PlanFeatureError, requirePlanFeature } from "../billing/subscription-limits";
import { SALE_SMS_MESSAGE_MAX } from "../sales/sale-sms";
import { requireStore } from "../stores/queries";
import { isNotificationError } from "./notifications-errors";
import { errorForLog } from "./notifications.redact";
import { sendSms } from "./notifications.service";
import { saveStoreMessagingSettings } from "./store-messaging.service";
import { CUSTOM_ORDER_SMS_MAX_LENGTH } from "./templates";

export type StoreMessagingState = {
  /** Set when the plan refused the write, so the form can open the upgrade dialog. */
  lockedFeature?: PlanFeatureKey;
  message?: string;
  status: "idle" | "error" | "success";
};

export async function saveStoreMessagingAction(
  _state: StoreMessagingState,
  formData: FormData
): Promise<StoreMessagingState> {
  const store = await requireStore();
  const smsEnabled = checked(formData, "smsEnabled");
  const orderCustomEnabled = checked(formData, "orderCustomEnabled");

  // SMS is a Starter feature. Saving with the master switch *off* is allowed on
  // any plan: every send is gated on `smsEnabled`, so this is the one control
  // that stops the store texting its customers, and a lapsed store must never
  // be locked out of reaching it.
  if (smsEnabled) {
    const refusal = await smsPlanRefusal(store.id);

    if (refusal) {
      return refusal;
    }
  }
  const orderCustomMessage = value(formData, "orderCustomMessage");

  // Only a blocking error while the switch is on. A seller clearing the box to
  // turn the message off should not be stopped and told to write one.
  if (orderCustomEnabled && !orderCustomMessage) {
    return {
      message: "Write the message you want sent, or switch that option off.",
      status: "error"
    };
  }

  if (orderCustomMessage.length > CUSTOM_ORDER_SMS_MAX_LENGTH) {
    return {
      message: `Your message is ${orderCustomMessage.length} characters. Keep it to ${CUSTOM_ORDER_SMS_MAX_LENGTH} or fewer.`,
      status: "error"
    };
  }

  // A textarea posts CRLF, and each line break would count and be sent as two.
  const saleCompleteMessage = value(formData, "saleCompleteMessage").replace(/\r\n?/g, "\n");

  if (saleCompleteMessage.length > SALE_SMS_MESSAGE_MAX) {
    return {
      message: `Your sale message is ${saleCompleteMessage.length} characters. Keep it to ${SALE_SMS_MESSAGE_MAX} or fewer.`,
      status: "error"
    };
  }

  try {
    await saveStoreMessagingSettings(store.id, {
      checkoutOtpEnabled: checked(formData, "checkoutOtpEnabled"),
      orderConfirmEnabled: checked(formData, "orderConfirmEnabled"),
      orderCustomEnabled,
      orderCustomMessage: orderCustomMessage || null,
      saleCompleteEnabled: checked(formData, "saleCompleteEnabled"),
      saleCompleteMessage: saleCompleteMessage || null,
      salePaymentEnabled: checked(formData, "salePaymentEnabled"),
      smsEnabled: checked(formData, "smsEnabled")
    });
  } catch (error) {
    return { message: readMessage(error, "Those settings could not be saved."), status: "error" };
  }

  revalidatePath("/dashboard/settings/sms");
  // The storefront reads both switches while rendering checkout, so a stale
  // page would keep asking for codes after the seller turned them off.
  // The internal route on purpose: /s/<slug> is what Next serves, and a
  // storefront hostname is a rewrite onto it. Revalidating the clean
  // address would quietly revalidate nothing.
  revalidatePath(`/s/${store.slug}/checkout`);
  // The sale form and a sale's payment box offer the text only while it is on.
  revalidatePath("/dashboard/sales", "layout");

  return { message: "Your SMS settings are saved.", status: "success" };
}

/**
 * One real message to a number the seller names.
 *
 * A gateway can accept a key and still refuse every message — a new Alpha SMS
 * account is locked to its own registered number until the first recharge — and
 * finding that out from a customer's failed order is the expensive way.
 */
export async function sendStoreTestSmsAction(
  _state: StoreMessagingState,
  formData: FormData
): Promise<StoreMessagingState> {
  const store = await requireStore();
  // Unlike saving, a test send spends a message straight away.
  const refusal = await smsPlanRefusal(store.id);

  if (refusal) {
    return refusal;
  }

  const phone = normalizeBangladeshPhone(value(formData, "recipient"));

  if (!phone) {
    return { message: "Enter a valid Bangladesh mobile number.", status: "error" };
  }

  try {
    const outcome = await sendSms({
      message: `Test message from ${store.name}. Your SMS setup is working.`,
      storeId: store.id,
      template: "order_confirmation",
      to: phone
    });

    if (outcome.status === "SENT") {
      return { message: `Sent to ${phone}. Check it arrived.`, status: "success" };
    }

    if (outcome.status === "BLOCKED") {
      return {
        message: "Your plan's monthly SMS allowance is used up, so nothing was sent.",
        status: "error"
      };
    }

    return {
      message: "Turn SMS on first, or ask support — the platform gateway is not set up yet.",
      status: "error"
    };
  } catch (error) {
    return { message: readMessage(error, "The test message could not be sent."), status: "error" };
  }
}

/**
 * Gateway and encryption failures already read as plain sentences a seller can
 * act on, so they are passed through. Anything else stays generic.
 */
function readMessage(error: unknown, fallback: string) {
  if (isNotificationError(error)) {
    return error.message;
  }

  if (error instanceof Error && error.name === "SecretBoxError") {
    return error.message;
  }

  console.error(`Store messaging action failed: ${errorForLog(error)}`);

  return fallback;
}

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

/** `null` when the plan allows SMS, otherwise the sentence to show. */
async function smsPlanRefusal(storeId: string): Promise<StoreMessagingState | null> {
  try {
    await requirePlanFeature(storeId, "sms_notifications");

    return null;
  } catch (error) {
    // Carried as a key so the form opens the shared upgrade dialog rather than
    // printing the refusal beside the switch the seller just tried to use.
    if (error instanceof PlanFeatureError) {
      return { lockedFeature: error.featureKey, message: error.message, status: "error" };
    }

    return {
      message: error instanceof Error ? error.message : "SMS is not included in your plan.",
      status: "error"
    };
  }
}

function checked(formData: FormData, key: string) {
  return formData.get(key) === "on" || formData.get(key) === "true";
}
