"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { SecretBoxError } from "../../lib/secret-box";
import type { GatedResult } from "../billing/plan-features";
import { PlanFeatureError, requirePlanFeature } from "../billing/subscription-limits";
import { requireStoreManager, StoreAccessError } from "../stores/queries";
import { SocialApiError } from "./providers/social-http";
import { MUSIC_MAX_BYTES } from "./reels/reel-upload";
import {
  connectChosenAccounts,
  connectTelegramAccount,
  disconnectSocialAccount,
  getSocialPostingSettings,
  saveSocialPostingSettings,
  setSocialAccountAutoPost,
  SocialPostingError
} from "./social-accounts.service";

import { removeStoreSocialApp, saveStoreSocialApp, SocialAppError } from "./social-apps.service";
import { isSocialOAuthProvider, type PostAs } from "./social-platforms";
import { saveVerificationFile } from "./social-verification-file";

/**
 * Which accounts a shop posts to, and what it says there. Owner and admin only:
 * these speak in the shop's name to everyone who follows it.
 *
 * Connecting and switching on need the plan. Disconnecting and switching off
 * never do, so a store that downgraded can always stop.
 */

export type SocialActionState = GatedResult & {
  fieldErrors?: Record<string, string>;
  message?: string;
  status: "error" | "idle" | "success";
};

const SETTINGS_PATH = "/dashboard/settings/social-posting";

export async function saveSocialPostingSettingsAction(
  _state: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    const enabled = formData.get("enabled") === "on";

    // Only the change to on. A lapsed store can still fix its caption or stop.
    if (enabled && !(await getSocialPostingSettings(storeId)).enabled) {
      await requirePlanFeature(storeId, "social_auto_post");
    }

    const file = formData.get("reelMusicFile");
    const upload = file instanceof File && file.size > 0 ? file : null;

    if (upload) {
      await requirePlanFeature(storeId, "social_auto_post");

      if (upload.size > MUSIC_MAX_BYTES) {
        throw new SocialPostingError("Keep the music file under 7 MB.");
      }

      if (formData.get("reelMusicRights") !== "on") {
        throw new SocialPostingError("Confirm that you may use this music in an advertisement.");
      }
    }

    await saveSocialPostingSettings(
      storeId,
      {
        captionTemplate: text(formData, "captionTemplate"),
        delayMinutes: text(formData, "delayMinutes") || "0",
        enabled,
        hashtags: text(formData, "hashtags"),
        postAs: text(formData, "postAs") as PostAs,
        reelMusic: text(formData, "reelMusic")
      },
      upload ? { data: Buffer.from(await upload.arrayBuffer()), name: upload.name } : undefined
    );

    return "Saved.";
  });
}

export async function saveSocialAppKeysAction(
  provider: string,
  _state: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    await requirePlanFeature(storeId, "social_auto_post");
    await saveStoreSocialApp(storeId, providerNamed(provider), {
      appId: text(formData, "appId"),
      appSecret: text(formData, "appSecret"),
      loginConfigId: text(formData, "loginConfigId")
    });

    return "Saved. Now press Connect.";
  });
}

export async function removeSocialAppKeysAction(provider: string): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    await removeStoreSocialApp(storeId, providerNamed(provider));

    return "Removed.";
  });
}

export async function saveVerificationFileAction(
  _state: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    await requirePlanFeature(storeId, "social_auto_post");

    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0 || file.size > 10_000) {
      throw new SocialAppError("Choose the .txt file TikTok gave you.");
    }

    await saveVerificationFile(storeId, { name: file.name, text: await file.text() });

    return "Uploaded. Now press Verify on TikTok.";
  });
}

function providerNamed(value: string) {
  if (!isSocialOAuthProvider(value)) {
    throw new SocialAppError("Unknown platform.");
  }

  return value;
}

export async function connectTelegramAction(
  _state: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    await requirePlanFeature(storeId, "social_auto_post");

    const name = await connectTelegramAccount(storeId, {
      botToken: text(formData, "botToken"),
      chat: text(formData, "chat")
    });

    return `${name} is connected.`;
  });
}

export async function connectChosenAccountsAction(
  sessionId: string,
  _state: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  let connected = 0;
  const result = await asManager(async ({ storeId, userId }) => {
    await requirePlanFeature(storeId, "social_auto_post");
    connected = await connectChosenAccounts(
      { id: sessionId, storeId, userId },
      formData.getAll("accounts").map(String)
    );

    return "Connected.";
  });

  if (result.status !== "success") {
    return result;
  }

  redirect(`${SETTINGS_PATH}?connected=${connected}`);
}

export async function setSocialAccountAutoPostAction(
  accountId: string,
  autoPost: boolean
): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    if (autoPost) {
      await requirePlanFeature(storeId, "social_auto_post");
    }

    await setSocialAccountAutoPost(storeId, accountId, autoPost);

    return "Saved.";
  });
}

export async function disconnectSocialAccountAction(accountId: string): Promise<SocialActionState> {
  return asManager(async ({ storeId }) => {
    await disconnectSocialAccount(storeId, accountId);

    return "Disconnected.";
  });
}

/** Resolves the store, runs, and turns a refusal into words. A redirect from the guard passes through. */
async function asManager(
  run: (scope: { storeId: string; userId: string }) => Promise<string>
): Promise<SocialActionState> {
  let scope: { storeId: string; userId: string };

  try {
    const { store, userId } = await requireStoreManager();

    scope = { storeId: store.id, userId: userId ?? "" };
  } catch (error) {
    if (error instanceof StoreAccessError) {
      return { message: error.message, status: "error" };
    }

    throw error;
  }

  try {
    const message = await run(scope);

    revalidatePath(SETTINGS_PATH, "layout");

    return { message, status: "success" };
  } catch (error) {
    if (error instanceof PlanFeatureError) {
      return { lockedFeature: error.featureKey, message: error.message, status: "error" };
    }

    if (error instanceof ZodError) {
      return {
        fieldErrors: Object.fromEntries(
          error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message])
        ),
        message: "Please fix the highlighted fields.",
        status: "error"
      };
    }

    if (
      error instanceof SocialPostingError ||
      error instanceof SocialAppError ||
      error instanceof SocialApiError
    ) {
      return { message: error.message, status: "error" };
    }

    if (error instanceof SecretBoxError) {
      return { message: "Connecting accounts is not set up on this server yet.", status: "error" };
    }

    console.error("[social] a settings change failed:", error);

    return { message: "That did not work. Please try again.", status: "error" };
  }
}

function text(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}
