import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import sharp from "sharp";
import { resolveLocalMediaPath } from "../media/storage";

/**
 * The photos a post is sent with.
 *
 * The storefront serves WebP. Instagram accepts only JPEG, TikTok only JPEG or
 * WebP, and Instagram also refuses anything taller than 4:5 or wider than
 * 1.91:1. So each photo is copied once as a JPEG in a shape every platform
 * takes, padded with white and never cropped, and the platforms are given the
 * address of that copy. They fetch it within the hour, so copies are cleared
 * after two days.
 */

const RENDITION_WIDTH = 1080;
const MIN_RATIO = 4 / 5;
const MAX_RATIO = 1.91;
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;
/** A copy this fresh is reused by the next platform instead of being made again. */
const REUSE_MS = 24 * 60 * 60 * 1000;
/** Photo copies and reels, half-made ones too. Never a shop's own music. */
const MADE_HERE = /^(?:social-[0-9a-f]{40}\.jpg|reel-[0-9a-f]{40}\.mp4(?:\.part)?)$/;

/** The address the outside world reaches this server's uploads at. */
export function publicMediaOrigin() {
  return (process.env.STORAGE_PUBLIC_URL || process.env.NEXTAUTH_URL || "").replace(/\/+$/, "");
}

/** Platforms download the photos themselves, which they cannot do from a laptop. */
export function canServePublicMedia(origin = publicMediaOrigin()) {
  try {
    const url = new URL(origin);

    return (
      url.protocol === "https:" &&
      url.hostname !== "localhost" &&
      !/^[\d.:[\]]+$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/** Public JPEG addresses for a product's photos, in order. One that cannot be read is left out. */
export async function socialImageUrls(storeId: string, urls: string[]) {
  const sources: Array<{ buffer: Buffer; url: string } | { external: string }> = [];

  for (const url of urls) {
    const buffer = await readProductImage(url);

    if (buffer) {
      sources.push({ buffer, url });
    } else if (/^https:\/\//i.test(url)) {
      // Hosted elsewhere. Handed on as it is: fetching an address a seller
      // typed would let them point this server at its own private network.
      sources.push({ external: url });
    }
  }

  const firstLocal = sources.find((source) => "buffer" in source);
  const ratio = firstLocal ? await displayRatio(firstLocal.buffer) : 1;
  const height = Math.round(RENDITION_WIDTH / ratio);
  const results: string[] = [];

  for (const source of sources) {
    if ("external" in source) {
      results.push(source.external);
      continue;
    }

    const name = `social-${createHash("sha1").update(`${source.url}|${height}`).digest("hex")}.jpg`;
    const key = `uploads/stores/${storeId}/social/${name}`;
    const path = resolveLocalMediaPath(key);

    if (path && (await ensureRendition(path, source.buffer, height))) {
      results.push(`${publicMediaOrigin()}/${key}`);
    }
  }

  return results;
}

async function ensureRendition(path: string, source: Buffer, height: number) {
  const existing = await stat(path).catch(() => null);

  if (existing && Date.now() - existing.mtimeMs < REUSE_MS) {
    return true;
  }

  try {
    const jpeg = await sharp(source)
      .rotate()
      .resize(RENDITION_WIDTH, height, { background: "#ffffff", fit: "contain" })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .jpeg({ quality: 88 })
      .toBuffer();

    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, jpeg);

    return true;
  } catch (error) {
    console.error("[social] a product photo could not be prepared:", error);

    return false;
  }
}

/** Every photo of one post shares the first one's shape, as a carousel must. */
async function displayRatio(buffer: Buffer) {
  try {
    const { autoOrient } = await sharp(buffer).metadata();

    return Math.min(MAX_RATIO, Math.max(MIN_RATIO, autoOrient.width / autoOrient.height));
  } catch {
    return 1;
  }
}

/** The file behind a stored image address, when it is one of ours. */
export async function readProductImage(url: string) {
  const inline = /^data:image\/[a-z+]+;base64,(.+)$/i.exec(url)?.[1];

  if (inline) {
    return Buffer.from(inline, "base64");
  }

  const path = localPath(stripOwnOrigin(url));

  return path ? readFile(/*turbopackIgnore: true*/ path).catch(() => null) : null;
}

function stripOwnOrigin(url: string) {
  const origin = publicMediaOrigin();

  return origin && url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
}

function localPath(url: string) {
  if (!url.startsWith("/") || url.startsWith("//")) {
    return null;
  }

  let key: string;

  try {
    key = decodeURIComponent((url.split(/[?#]/)[0] ?? "").slice(1));
  } catch {
    return null;
  }

  if (key.startsWith("uploads/")) {
    return resolveLocalMediaPath(key);
  }

  // The demo catalogue's photos, which ship with the app.
  if (key.startsWith("demo-assets/") && !key.includes("\0")) {
    const root = join(/*turbopackIgnore: true*/ process.cwd(), "public", "demo-assets");
    const target = resolve(/*turbopackIgnore: true*/ process.cwd(), "public", key);
    const within = relative(root, target);

    return within && !within.startsWith("..") && !isAbsolute(within) ? target : null;
  }

  return null;
}

/** Deletes copies and reels posted long ago. Touches nothing else in the folder. */
export async function pruneSocialImages(now = Date.now()) {
  const stores = join(/*turbopackIgnore: true*/ process.cwd(), "public", "uploads", "stores");

  for (const store of await readdir(stores).catch(() => [])) {
    const folder = join(stores, store, "social");

    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      const file = MADE_HERE.test(name) ? await stat(path).catch(() => null) : null;

      if (file && now - file.mtimeMs > KEEP_MS) {
        await unlink(path).catch(() => undefined);
      }
    }
  }
}
