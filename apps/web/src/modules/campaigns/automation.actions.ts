"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { PlanFeatureError, requirePlanFeature } from "../billing/subscription-limits";
import type { GatedResult, PlanFeatureKey } from "../billing/plan-features";
import { requireStoreManager, StoreAccessError } from "../stores/queries";
import { audienceRulesSchema, type AudienceRules } from "./audience.schema";
import type { AutomationFormInput } from "./automation.schema";
import {
  AutomationError,
  deleteAutomation,
  saveAutomation,
  setAutomationEnabled
} from "./automation.service";

export type AutomationActionState = {
  fieldErrors?: Record<string, string>;
  /** Set when the plan refused, so the form opens the upgrade dialog instead of a red box. */
  lockedFeature?: PlanFeatureKey;
  message?: string;
  status: "error" | "idle";
};

/**
 * Every action here is an owner's or an admin's. An automation spends the
 * store's SMS allowance on its own, every few days, with nobody watching — a
 * decision of the same weight as the shop's SMS settings, which are
 * manager-only for the same reason.
 *
 * Two plan gates, the campaign workspace's split: writing an automation is the
 * `campaigns` workspace (Growth), and switching one **on** is `sms_automation`
 * (Pro), the key that buys sending campaigns. Switching off and deleting are
 * ungated, so a store that downgraded can always stop one.
 */
const AUTOMATIONS_PATH = "/dashboard/marketing/automations";

export async function saveAutomationAction(
  automationId: string | null,
  _state: AutomationActionState,
  formData: FormData
): Promise<AutomationActionState> {
  const guard = await managerStore();

  if (guard.store === null) {
    return guard.refused;
  }

  const { store } = guard;
  let savedId: string;

  try {
    const input = automationInputFromFormData(formData);

    await requirePlanFeature(store.id, input.enabled ? "sms_automation" : "campaigns");

    const saved = await saveAutomation(store.id, store.timezone, automationId, input);

    savedId = saved.id;
  } catch (error) {
    return automationErrorState(error);
  }

  revalidatePath(AUTOMATIONS_PATH);
  redirect(`${AUTOMATIONS_PATH}/${savedId}?saved=1`);
}

export async function setAutomationEnabledAction(
  automationId: string,
  enabled: boolean
): Promise<AutomationActionState> {
  const guard = await managerStore();

  if (guard.store === null) {
    return guard.refused;
  }

  const { store } = guard;

  try {
    if (enabled) {
      await requirePlanFeature(store.id, "sms_automation");
    }

    await setAutomationEnabled(store.id, store.timezone, automationId, enabled);
  } catch (error) {
    return automationErrorState(error);
  }

  revalidatePath(AUTOMATIONS_PATH);
  revalidatePath(`${AUTOMATIONS_PATH}/${automationId}`);

  return { status: "idle" };
}

export async function deleteAutomationAction(automationId: string): Promise<GatedResult> {
  const { store } = await requireStoreManager();

  await deleteAutomation(store.id, automationId);

  revalidatePath(AUTOMATIONS_PATH);
  redirect(`${AUTOMATIONS_PATH}?deleted=1`);
}

/**
 * The manager guard, outside any try that would swallow its redirect: with no
 * store, or a locked one, `requireStore` redirects, and that must reach Next.
 * A member is answered with the guard's own sentence instead of a crash.
 */
async function managerStore(): Promise<
  | { refused: null; store: Awaited<ReturnType<typeof requireStoreManager>>["store"] }
  | { refused: AutomationActionState; store: null }
> {
  try {
    const { store } = await requireStoreManager();

    return { refused: null, store };
  } catch (error) {
    if (error instanceof StoreAccessError) {
      return { refused: { message: error.message, status: "error" }, store: null };
    }

    throw error;
  }
}

function automationInputFromFormData(formData: FormData): AutomationFormInput {
  const audienceId = stringValue(formData.get("audienceId"));

  return {
    audienceId: audienceId || undefined,
    body: stringValue(formData.get("body")),
    couponId: stringValue(formData.get("couponId")) || undefined,
    enabled: formData.get("enabled") === "on",
    frequency: stringValue(formData.get("frequency")) as AutomationFormInput["frequency"],
    name: stringValue(formData.get("name")),
    // Ignored when a saved audience is chosen; the service writes null then.
    ...(audienceId ? {} : { rules: parseRules(formData.get("rules")) }),
    startsAt: stringValue(formData.get("startsAt"))
  };
}

/**
 * Rules arrive as JSON in a hidden field. Unlike a campaign draft, an
 * automation does not fall back to anything when they are unreadable: it
 * refuses to save, because "everyone" is the wrong guess for a message that
 * will repeat by itself.
 */
function parseRules(value: FormDataEntryValue | null): AudienceRules {
  try {
    const parsed = audienceRulesSchema.safeParse(JSON.parse(stringValue(value) || "null"));

    if (parsed.success) {
      return parsed.data;
    }
  } catch {
    // Falls through to the refusal below.
  }

  throw new AutomationError("Choose who this automation should go to.", "rules");
}

function stringValue(value: FormDataEntryValue | null | undefined) {
  return String(value ?? "").trim();
}

function automationErrorState(error: unknown): AutomationActionState {
  if (error instanceof ZodError) {
    return {
      fieldErrors: Object.fromEntries(
        error.issues.map((issue) => [
          issue.path.length ? String(issue.path[0]) : "form",
          issue.message
        ])
      ),
      message: "Please fix the highlighted fields.",
      status: "error"
    };
  }

  if (error instanceof AutomationError) {
    return {
      fieldErrors: { [error.field]: error.message },
      message: error.message,
      status: "error"
    };
  }

  if (error instanceof PlanFeatureError) {
    return { lockedFeature: error.featureKey, message: error.message, status: "error" };
  }

  return {
    message: error instanceof Error ? error.message : "The automation could not be saved.",
    status: "error"
  };
}
