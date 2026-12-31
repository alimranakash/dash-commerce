import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveLocalMediaPath } from "../media/storage";
import { SocialAppError } from "./social-apps.service";
import { publicMediaOrigin } from "./social-media-files";

/**
 * TikTok downloads photos only from an address its app has proved it controls.
 *
 * A seller cannot prove that for all of StoreIM, but TikTok also accepts one
 * folder, and every shop's photos already have a folder of their own. TikTok
 * hands the seller a small text file, they hand it to us, and it is served from
 * that folder.
 */

const MAX_BYTES = 1000;

/** The folder a shop's photos are sent from, written the way TikTok asks for it. */
export function socialPhotoPrefix(storeId: string) {
  return `${publicMediaOrigin()}/uploads/stores/${storeId}/social/`;
}

/** Saves the file as it is, once it is certain to be a short piece of plain text. */
export async function saveVerificationFile(storeId: string, file: { name: string; text: string }) {
  const path = /^[\w-]{1,120}\.txt$/.test(file.name)
    ? resolveLocalMediaPath(`uploads/stores/${storeId}/social/${file.name}`)
    : null;

  if (!path || file.text.length > MAX_BYTES || !/^[\w=.:/ \r\n-]+$/.test(file.text)) {
    throw new SocialAppError(
      "That is not TikTok's file. Upload the .txt file exactly as TikTok gave it to you."
    );
  }

  await mkdir(/*turbopackIgnore: true*/ dirname(path), { recursive: true });
  await writeFile(/*turbopackIgnore: true*/ path, file.text);

  return `${socialPhotoPrefix(storeId)}${file.name}`;
}
