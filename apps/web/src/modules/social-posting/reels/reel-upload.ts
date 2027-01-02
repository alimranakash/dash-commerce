import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveLocalMediaPath } from "../../media/storage";
import { SocialApiError } from "../providers/social-http";
import { runFfmpeg } from "./reel-render";

/** A shop's own music: checked to be sound, cut short and levelled like the rest. */

export const MUSIC_MAX_BYTES = 7 * 1024 * 1024;

const KEEP_SECONDS = 30;

/** Saves the music and returns its storage key, or null when the file is not music we can read. */
export async function saveReelMusic(storeId: string, data: Buffer) {
  const format = soundFormat(data);
  const key = `uploads/stores/${storeId}/social/music-${randomUUID()}.m4a`;
  const output = resolveLocalMediaPath(key);

  if (!format || !output) {
    return null;
  }

  const folder = await mkdtemp(join(tmpdir(), "dash-music-"));
  const source = join(folder, "source");

  try {
    await writeFile(/*turbopackIgnore: true*/ source, data);
    await mkdir(/*turbopackIgnore: true*/ dirname(output), { recursive: true });
    await runFfmpeg([
      ...["-hide_banner", "-loglevel", "error", "-nostdin", "-y"],
      // Told what the file is, and allowed nothing but files: left to guess,
      // ffmpeg would follow a playlist to any address written in it.
      ...["-protocol_whitelist", "file", "-f", format, "-i", source],
      ...["-map", "0:a:0", "-t", String(KEEP_SECONDS), "-af", "loudnorm=I=-14:TP=-1.5:LRA=11"],
      ...["-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", "160k", "-map_metadata", "-1"],
      ...["-movflags", "+faststart", output]
    ]);

    return key;
  } catch (error) {
    await rm(/*turbopackIgnore: true*/ output, { force: true });

    if (error instanceof SocialApiError && error.kind === "retry") {
      return null;
    }

    throw error;
  } finally {
    await rm(folder, { force: true, recursive: true }).catch(() => undefined);
  }
}

/** What the bytes are, whatever the file is called. */
export function soundFormat(data: Buffer): "mov" | "mp3" | "wav" | null {
  const head = data.subarray(0, 12).toString("latin1");

  if (head.startsWith("RIFF") && head.slice(8) === "WAVE") {
    return "wav";
  }

  if (head.slice(4, 8) === "ftyp") {
    return "mov";
  }

  return head.startsWith("ID3") || (data[0] === 0xff && ((data[1] ?? 0) & 0xe0) === 0xe0)
    ? "mp3"
    : null;
}
