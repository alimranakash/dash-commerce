import { createHash } from "node:crypto";
import { mkdir, stat, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { resolveLocalMediaPath } from "../media/storage";
import { SocialApiError } from "./providers/social-http";
import { accentColor, type ReelWords } from "./reels/reel-frames";
import { OWN_MUSIC, pickReelTrack } from "./reels/reel-music";
import { REEL_MAX_PHOTOS } from "./reels/reel-plan";
import { renderReel } from "./reels/reel-render";
import { getSocialPostingSettings } from "./social-accounts.service";
import { readProductImage } from "./social-media-files";
import type { SocialPostingSettings } from "./social-posting.schema";
import { loadPostingProduct, type PostingProduct, type PostingStore } from "./social-product";

/**
 * A product's reel: a short video of its photos, with its name and price, cut to
 * music.
 *
 * Named by everything that is drawn in it, so Facebook, Instagram and the
 * seller's own preview share one file, and a changed price makes a new one.
 * The files are cleared after two days with the photo copies.
 *
 * One is made at a time across the whole server. Whoever asks for the one being
 * made waits for it; anyone else is told to come back, because a post that
 * waits its turn while claimed would look abandoned. On `globalThis` for the
 * same reason as the account locks.
 */

const globalForReels = globalThis as unknown as {
  dashReels?: { failures: Map<string, string>; running: Map<string, Promise<void>> };
};
const reels = (globalForReels.dashReels ??= { failures: new Map(), running: new Map() });

/** Raised when the look of a reel changes, so an old file is not taken for a new one. */
const LOOK_VERSION = 1;
/** What the cuts are timed to when nobody has measured the track. */
const OWN_MUSIC_BPM = 120;

type ReelJob = {
  key: string;
  make: () => Promise<void>;
  path: string;
};

/** The finished file, or null when another reel is being made and this one must wait. */
export async function reelForPost(
  store: PostingStore,
  productId: string,
  product: PostingProduct,
  settings: SocialPostingSettings
) {
  const job = reelJob(store, productId, product, settings);

  if (!(await isReady(job))) {
    const started = start(job);

    if (!started) {
      return null;
    }

    await started;
  }

  return job.path;
}

export type ReelPreview =
  | { message: string; status: "failed" }
  | { status: "ready"; url: string }
  | { status: "working" };

/**
 * For the product page, which asks again every few seconds. `run` is handed the
 * work so the answer does not wait for it.
 */
export async function previewReel(
  store: PostingStore,
  productId: string,
  run: (work: Promise<void>) => void
): Promise<ReelPreview> {
  const settings = await getSocialPostingSettings(store.id);
  const product = await loadPostingProduct(store, productId, settings.hashtags);

  if (!product) {
    return { message: "Set the product to Active and Public and save it first.", status: "failed" };
  }

  let job: ReelJob;

  try {
    job = reelJob(store, productId, product, settings);
  } catch (error) {
    return { message: messageOf(error), status: "failed" };
  }

  if (await isReady(job)) {
    return { status: "ready", url: `/${job.key}` };
  }

  const failure = reels.failures.get(job.key);

  if (failure) {
    // Told once, so that asking again tries again.
    reels.failures.delete(job.key);

    return { message: failure, status: "failed" };
  }

  const work = start(job);

  if (work) {
    run(
      work.catch((error: unknown) => {
        reels.failures.set(job.key, messageOf(error));
      })
    );
  }

  return { status: "working" };
}

function start(job: ReelJob) {
  const same = reels.running.get(job.key);

  if (same) {
    return same;
  }

  if (reels.running.size > 0) {
    return null;
  }

  const work = job.make().finally(() => reels.running.delete(job.key));

  reels.running.set(job.key, work);

  return work;
}

function reelJob(
  store: PostingStore,
  productId: string,
  product: PostingProduct,
  settings: SocialPostingSettings
): ReelJob {
  const photos = product.images.slice(0, REEL_MAX_PHOTOS);

  if (photos.length === 0) {
    throw new SocialApiError("permanent", "A reel needs a photo. Add one to the product first.");
  }

  const words: ReelWords = {
    accent: accentColor(product.look.accent),
    callToAction: /[\u0980-\u09ff]/.test(settings.captionTemplate) ? "অর্ডার করুন" : "Order now",
    discount: product.discount > 0 ? `-${product.discount}%` : "",
    oldPrice: product.caption.oldPrice,
    price: product.caption.price,
    site: product.look.site,
    store: product.caption.store,
    title: product.caption.title
  };
  const music = musicFor(settings, productId);
  const { logoUrl } = product.look;
  const name = createHash("sha1")
    .update(JSON.stringify([LOOK_VERSION, productId, words, photos, logoUrl, music.file]))
    .digest("hex");
  const key = `uploads/stores/${store.id}/social/reel-${name}.mp4`;
  const path = resolveLocalMediaPath(key);

  if (!path) {
    throw new SocialApiError("permanent", "The video could not be saved.");
  }

  return {
    key,
    make: async () => {
      const readable = (await Promise.all(photos.map(readProductImage))).filter(
        (photo) => photo !== null
      );

      if (readable.length === 0) {
        throw new SocialApiError(
          "permanent",
          "The product's photos could not be read. Upload them again, then retry."
        );
      }

      await mkdir(/*turbopackIgnore: true*/ dirname(path), { recursive: true });
      await renderReel({
        bpm: music.bpm,
        logo: logoUrl ? await readProductImage(logoUrl) : null,
        musicFile: music.file,
        output: path,
        photos: readable,
        seed: productId,
        words
      });
    },
    path
  };
}

/** The shop's own track when it chose that and has one, else one of ours. */
function musicFor(settings: SocialPostingSettings, productId: string) {
  const own =
    settings.reelMusic === OWN_MUSIC && settings.reelMusicFile
      ? resolveLocalMediaPath(settings.reelMusicFile)
      : null;

  if (own) {
    return { bpm: OWN_MUSIC_BPM, file: own };
  }

  const track = pickReelTrack(settings.reelMusic, productId);

  return {
    bpm: track.bpm,
    file: join(/*turbopackIgnore: true*/ process.cwd(), "public", "reel-music", `${track.id}.m4a`)
  };
}

/** Touched when it is used again, so it is not cleared from under a post. */
async function isReady(job: ReelJob) {
  const file = await stat(/*turbopackIgnore: true*/ job.path).catch(() => null);

  if (!file) {
    return false;
  }

  await utimes(/*turbopackIgnore: true*/ job.path, new Date(), new Date()).catch(() => undefined);

  return true;
}

function messageOf(error: unknown) {
  if (error instanceof SocialApiError) {
    return error.message;
  }

  console.error("[social] a reel failed unexpectedly:", error);

  return "The video could not be made. Please try again.";
}
