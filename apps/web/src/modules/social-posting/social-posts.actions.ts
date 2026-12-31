"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { ZodError } from "zod";
import type { GatedResult } from "../billing/plan-features";
import { PlanFeatureError, requirePlanFeature } from "../billing/subscription-limits";
import { requireStore } from "../stores/queries";
import { SocialPostingError } from "./social-accounts.service";
import { cancelPost, retryPost, runSocialPostsNow, shareProduct } from "./social-posts.service";
import type { ShareProductInput } from "./social-posting.schema";

/**
 * Sharing one product: catalogue work, open to every member, as creating the
 * product that would have been posted on its own already is. They can only reach
 * accounts an owner connected.
 */

export type SocialPostActionResult = GatedResult & { message: string; ok: boolean };

export async function shareProductAction(input: ShareProductInput) {
  return asMember(input.productId, async (storeId) => {
    await requirePlanFeature(storeId, "social_auto_post");

    const ids = await shareProduct(storeId, input);

    after(() => runSocialPostsNow(storeId, ids));

    return ids.length === 1 ? "Posting now." : `Posting to ${ids.length} accounts now.`;
  });
}

export async function retrySocialPostAction(postId: string, productId: string) {
  return asMember(productId, async (storeId) => {
    await requirePlanFeature(storeId, "social_auto_post");
    await retryPost(storeId, postId);
    after(() => runSocialPostsNow(storeId, [postId]));

    return "Trying again now.";
  });
}

/** Ungated: stopping something is never sold. */
export async function cancelSocialPostAction(postId: string, productId: string) {
  return asMember(productId, async (storeId) => {
    await cancelPost(storeId, postId);

    return "Cancelled.";
  });
}

async function asMember(
  productId: string,
  run: (storeId: string) => Promise<string>
): Promise<SocialPostActionResult> {
  const store = await requireStore();

  try {
    const message = await run(store.id);

    revalidatePath("/dashboard/settings/social-posting");
    revalidatePath(`/dashboard/products/${productId}/edit`);

    return { message, ok: true };
  } catch (error) {
    if (error instanceof PlanFeatureError) {
      return { lockedFeature: error.featureKey, message: error.message, ok: false };
    }

    if (error instanceof SocialPostingError) {
      return { message: error.message, ok: false };
    }

    if (error instanceof ZodError) {
      return { message: error.issues[0]?.message ?? "Check the caption.", ok: false };
    }

    console.error("[social] a share failed:", error);

    return { message: "That did not work. Please try again.", ok: false };
  }
}
