import { existsSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { constants, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { SocialApiError } from "../providers/social-http";
import { drawEndCard, drawShot, drawWords, type ReelWords } from "./reel-frames";
import { planReel, reelArguments } from "./reel-plan";

/**
 * Draws one reel and encodes it with ffmpeg.
 *
 * The web server does this itself, so it is kept small: two threads at a low
 * priority, and never two at once (`social-reels.service.ts` sees to that). A
 * reel takes about 20 seconds of one core and 400 MB while it is made.
 */

const TIMEOUT_MS = 4 * 60_000;

/**
 * Taken from Node by name rather than imported: the build follows an imported
 * `spawn` to the program it starts, and given one only known at run time it
 * packs the whole repository into the server's file list.
 */
const { spawn } = process.getBuiltinModule("node:child_process");

/**
 * `FFMPEG_PATH` if set, then the copy `ffmpeg-static` downloads on install, then
 * the system's. That package is optional, so a download that fails costs a
 * server its reels and not its deploy.
 */
function ffmpegCommand() {
  if (process.env.FFMPEG_PATH) {
    return process.env.FFMPEG_PATH;
  }

  const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";

  // Where npm puts it: hoisted to the repo root, or beside the app.
  for (const root of ["../../node_modules", "node_modules"]) {
    const path = join(/*turbopackIgnore: true*/ process.cwd(), root, "ffmpeg-static", name);

    if (existsSync(/*turbopackIgnore: true*/ path)) {
      return path;
    }
  }

  return name;
}

export async function renderReel(input: {
  bpm: number;
  logo: Buffer | null;
  musicFile: string;
  /** Where the finished file goes. Nothing is there until it is finished. */
  output: string;
  photos: Buffer[];
  seed: string;
  words: ReelWords;
}) {
  const plan = planReel({ bpm: input.bpm, photoCount: input.photos.length, seed: input.seed });
  const folder = await mkdtemp(join(tmpdir(), "dash-reel-"));
  const partial = `${input.output}.part`;

  try {
    const shots: string[] = [];
    const save = async (name: string, data: Buffer) => {
      const path = join(folder, name);

      await writeFile(/*turbopackIgnore: true*/ path, data);

      return path;
    };

    for (const [index, shot] of plan.shots.entries()) {
      shots.push(
        await save(`${index}.jpg`, await drawShot(input.photos[shot.photo]!, shot.framing))
      );
    }

    await runFfmpeg(
      reelArguments(plan, {
        endCard: await save("end.jpg", await drawEndCard(input.words, input.logo)),
        music: input.musicFile,
        output: partial,
        overlay: await save("words.png", await drawWords(input.words)),
        shots
      })
    );
    await rename(/*turbopackIgnore: true*/ partial, /*turbopackIgnore: true*/ input.output);
  } finally {
    await rm(/*turbopackIgnore: true*/ partial, { force: true }).catch(() => undefined);
    await rm(/*turbopackIgnore: true*/ folder, { force: true, recursive: true }).catch(
      () => undefined
    );
  }
}

export async function runFfmpeg(args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegCommand(), args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    let said = "";

    if (child.pid) {
      try {
        // Shoppers' pages come first.
        setPriority(child.pid, constants.priority.PRIORITY_LOW);
      } catch {
        // It runs all the same.
      }
    }

    child.stderr.on("data", (chunk: Buffer) => {
      said = `${said}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      console.error("[social] ffmpeg could not start:", error.message);
      reject(
        new SocialApiError(
          "permanent",
          "This server cannot make videos yet. Please contact StoreIM support."
        )
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);

      if (code === 0) {
        resolve();
      } else {
        console.error(`[social] ffmpeg stopped with ${code}:`, said);
        reject(new SocialApiError("retry", "The video could not be made."));
      }
    });
  });
}
