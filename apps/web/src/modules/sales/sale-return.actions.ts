"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getCurrentUser } from "../../lib/auth";
import type { PlanFeatureKey } from "../billing/plan-features";
import { PlanFeatureError, requirePlanFeature } from "../billing/subscription-limits";
import { LoyaltyError } from "../loyalty/loyalty.rules";
import { errorForLog } from "../notifications/notifications.redact";
import { requireStore } from "../stores/queries";
import { SALE_RETURNS_PATH, SaleReturnError, saleReturnHref } from "./sale-return";
import type { CreateSaleReturnInput } from "./sale-return.schema";
import { cancelSaleReturn, createSaleReturn } from "./sale-return.service";

export type SaleReturnActionState = {
  fieldErrors?: Record<string, string>;
  /** Set when the plan refused the write, so the form opens the upgrade dialog instead. */
  lockedFeature?: PlanFeatureKey;
  message?: string;
  status: "error" | "idle";
};

/*
 * Returns are counter work, like the sale they come from: any team member may
 * record or cancel one, under the store the session resolved. Both are writes
 * to stock and money, so both sit behind the `sales` entitlement exactly as
 * recording and voiding a sale do. Nothing the browser sends names a store or
 * a price — the sale is re-read under its row lock and priced on the server.
 */

export async function createSaleReturnFormAction(
  saleId: string,
  _state: SaleReturnActionState,
  formData: FormData
): Promise<SaleReturnActionState> {
  const store = await requireStore();
  let created: { id: string; saleId: string };

  try {
    await requirePlanFeature(store.id, "sales");
    created = await createSaleReturn(
      await contextFromStore(store),
      saleId,
      saleReturnInputFromFormData(formData)
    );
  } catch (error) {
    return saleReturnErrorState(error, "The return could not be recorded. Nothing was changed.");
  }

  revalidateSaleReturnPaths(created.saleId);
  redirect(`${saleReturnHref(created.id)}?created=1`);
}

/** Takes no fields: the return is named by the bound id, and the form only confirms. */
export async function cancelSaleReturnFormAction(returnId: string): Promise<SaleReturnActionState> {
  const store = await requireStore();
  let saleId: string;

  try {
    await requirePlanFeature(store.id, "sales");
    ({ saleId } = await cancelSaleReturn(await contextFromStore(store), returnId));
  } catch (error) {
    return saleReturnErrorState(error, "The return could not be cancelled. Nothing was changed.");
  }

  revalidateSaleReturnPaths(saleId);
  redirect(`${saleReturnHref(returnId)}?cancelled=1`);
}

async function contextFromStore(store: { id: string; organizationId: string }) {
  return {
    organizationId: store.organizationId,
    storeId: store.id,
    // From the session, never the form: it is who recorded or cancelled the return.
    userId: (await getCurrentUser())?.id ?? null
  };
}

function saleReturnInputFromFormData(formData: FormData): CreateSaleReturnInput {
  return {
    items: saleReturnLinesFromFormData(formData),
    note: optionalValue(formData.get("note")),
    reason: stringValue(formData.get("reason")) as CreateSaleReturnInput["reason"],
    refundAmount: stringValue(formData.get("refundAmount")) || "0",
    refundMethod: (stringValue(formData.get("refundMethod")) ||
      "NONE") as CreateSaleReturnInput["refundMethod"],
    refundReference: optionalValue(formData.get("refundReference")),
    returnDate: stringValue(formData.get("returnDate"))
  };
}

/**
 * The lines arrive as one JSON field, as an order return's do: rows the
 * browser builds, none of them trusted — each names a sale line the service
 * re-reads under the sale's lock.
 */
function saleReturnLinesFromFormData(formData: FormData): CreateSaleReturnInput["items"] {
  try {
    const parsed: unknown = JSON.parse(String(formData.get("items") ?? "[]"));

    return Array.isArray(parsed) ? (parsed as CreateSaleReturnInput["items"]) : [];
  } catch {
    return [];
  }
}

/**
 * A refusal the seller can act on, said as it is; anything else as the
 * fallback, so a database error never reaches the counter screen verbatim.
 */
function saleReturnErrorState(error: unknown, fallback: string): SaleReturnActionState {
  if (error instanceof PlanFeatureError) {
    return { lockedFeature: error.featureKey, message: error.message, status: "error" };
  }

  if (error instanceof ZodError) {
    return {
      fieldErrors: Object.fromEntries(
        error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message])
      ),
      message: error.issues[0]?.message ?? "Please fix the highlighted fields.",
      status: "error"
    };
  }

  if (error instanceof SaleReturnError || error instanceof LoyaltyError) {
    return { message: error.message, status: "error" };
  }

  console.error(`[sales] return step failed: ${errorForLog(error)}`);

  return { message: fallback, status: "error" };
}

function revalidateSaleReturnPaths(saleId: string) {
  revalidatePath(SALE_RETURNS_PATH);
  revalidatePath("/dashboard/sales");
  revalidatePath(`/dashboard/sales/${saleId}`);
  // Restocking moves stock, which these pages read.
  revalidatePath("/dashboard/products");
  revalidatePath("/dashboard/inventory");
}

function stringValue(value: FormDataEntryValue | null | undefined) {
  return String(value ?? "").trim();
}

function optionalValue(value: FormDataEntryValue | null | undefined) {
  return stringValue(value) || undefined;
}
