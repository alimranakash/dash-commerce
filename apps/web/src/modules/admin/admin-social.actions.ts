"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  removeSocialApp,
  saveSocialApp,
  SocialAppError
} from "../social-posting/social-apps.service";
import { isSocialOAuthProvider } from "../social-posting/social-platforms";
import { requirePlatformAdmin } from "./admin.auth";

export type SocialAppState = {
  message?: string;
  status: "idle" | "error" | "success";
};

export async function saveSocialAppAction(
  _state: SocialAppState,
  formData: FormData
): Promise<SocialAppState> {
  await requirePlatformAdmin();

  const text = (name: string) => String(formData.get(name) ?? "");
  const provider = text("provider");

  if (!isSocialOAuthProvider(provider)) {
    return { message: "Unknown platform.", status: "error" };
  }

  try {
    await saveSocialApp(provider, {
      appId: text("appId"),
      appSecret: text("appSecret"),
      loginConfigId: text("loginConfigId")
    });
  } catch (error) {
    return { message: readMessage(error), status: "error" };
  }

  revalidatePath("/admin/social");

  return { message: "Saved. Sellers can connect it now.", status: "success" };
}

export async function removeSocialAppAction(provider: string): Promise<SocialAppState> {
  await requirePlatformAdmin();

  if (!isSocialOAuthProvider(provider)) {
    return { message: "Unknown platform.", status: "error" };
  }

  await removeSocialApp(provider);
  revalidatePath("/admin/social");

  return { message: "Removed. Accounts connected through it have stopped.", status: "success" };
}

/** Never logs the error itself: a database error can quote the secret it was given. */
function readMessage(error: unknown) {
  if (error instanceof z.ZodError) {
    return error.issues[0]?.message ?? "Check the fields.";
  }

  if (
    error instanceof SocialAppError ||
    (error instanceof Error && error.name === "SecretBoxError")
  ) {
    return error.message;
  }

  console.error("[social] an app could not be saved:", error instanceof Error ? error.name : "");

  return "That could not be saved. Please try again.";
}
