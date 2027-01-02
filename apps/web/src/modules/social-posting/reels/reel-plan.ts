import { seedOf } from "./reel-music";

/**
 * What a reel shows and when, and the ffmpeg command that draws it.
 *
 * Pure. Every cut lands on a beat of the track, which is most of what makes a
 * slideshow feel like a reel. Sizes and the encoding are what Facebook and
 * Instagram both publish as accepted: 1080x1920, H.264, AAC, 3 to 90 seconds.
 */

export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;
export const REEL_FPS = 30;
/** Stills are drawn larger than the video, so a slow zoom has detail to move into. */
export const FRAME_SCALE = 1.5;
/** As many of a product's photos as a reel shows. */
export const REEL_MAX_PHOTOS = 5;

const MIN_SHOTS = 4;
const SHOT_SECONDS = 2;
const END_SECONDS = 3;
const TRANSITION_SECONDS = 0.4;
/** Changes between photos. All of them exist in ffmpeg 4.4 and later. */
const TRANSITIONS = ["slideleft", "fadewhite", "smoothup", "circleopen", "slideup", "smoothleft"];

/** `close` fills the frame with the middle of the photo; `fit` shows all of it. */
export type ReelShot = { framing: "close" | "fit"; photo: number };

export type ReelPlan = {
  beatSeconds: number;
  /** When each picture after the first takes over, the last being the end card. */
  cuts: number[];
  shots: ReelShot[];
  totalSeconds: number;
  transitions: string[];
};

/** Every photo once, then closer looks at them until there is enough to cut between. */
export function planShots(photoCount: number): ReelShot[] {
  const photos = Math.min(Math.max(1, photoCount), REEL_MAX_PHOTOS);
  const shots: ReelShot[] = Array.from({ length: photos }, (_, photo) => ({
    framing: "fit",
    photo
  }));

  for (let extra = 0; shots.length < MIN_SHOTS; extra += 1) {
    // One photo alone goes whole, close, whole, close rather than close thrice.
    shots.push({
      framing: photos === 1 && extra % 2 === 1 ? "fit" : "close",
      photo: extra % photos
    });
  }

  return shots;
}

export function planReel(input: { bpm: number; photoCount: number; seed: string }): ReelPlan {
  const beatSeconds = 60 / input.bpm;
  const beats = (seconds: number) => Math.max(1, Math.round(seconds / beatSeconds)) * beatSeconds;
  const shots = planShots(input.photoCount);
  const shotSeconds = beats(SHOT_SECONDS);
  const offset = seedOf(input.seed);

  return {
    beatSeconds,
    cuts: shots.map((_, index) => shotSeconds * (index + 1)),
    shots,
    totalSeconds: shotSeconds * shots.length + beats(END_SECONDS),
    transitions: shots.map((_, index) =>
      index === shots.length - 1 ? "fade" : TRANSITIONS[(offset + index) % TRANSITIONS.length]!
    )
  };
}

/** One file per shot, then the end card, the words over the shots, and the music. */
export type ReelFiles = {
  endCard: string;
  music: string;
  output: string;
  overlay: string;
  shots: string[];
};

export function reelArguments(plan: ReelPlan, files: ReelFiles) {
  const half = TRANSITION_SECONDS / 2;
  const stills = [...files.shots, files.endCard];
  const starts = stills.map((_, index) => (index === 0 ? 0 : plan.cuts[index - 1]! - half));
  const ends = stills.map((_, index) =>
    index === stills.length - 1 ? plan.totalSeconds : plan.cuts[index]! + half
  );
  const total = plan.totalSeconds.toFixed(3);
  const wordsEnd = plan.cuts[plan.cuts.length - 1]! - half;
  const filters = stills.map((_, index) => {
    const frames = Math.ceil((ends[index]! - starts[index]!) * REEL_FPS) + 1;
    const last = index === stills.length - 1;
    const travel = last ? 0.03 : 0.1;
    const drift =
      index % 2 === 0 ? `1+${travel}*on/${frames}` : `${1 + travel}-${travel}*on/${frames}`;
    // A small push on every beat, measured from the start of the track.
    const beat = plan.beatSeconds.toFixed(5);
    const pulse = last
      ? ""
      : `+0.018*exp(-7*mod(on/${REEL_FPS}+${starts[index]!.toFixed(4)},${beat}))`;

    // Repeated before the zoom and not by it: asked for all its frames at once,
    // the zoom keeps every one in memory until its turn comes.
    return (
      `[${index}:v]format=yuv444p,loop=loop=${frames - 1}:size=1,zoompan=z='${drift}${pulse}'` +
      `:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:fps=${REEL_FPS}` +
      `:s=${REEL_WIDTH}x${REEL_HEIGHT},setsar=1[s${index}]`
    );
  });
  let previous = "s0";

  for (let index = 1; index < stills.length; index += 1) {
    filters.push(
      `[${previous}][s${index}]xfade=transition=${plan.transitions[index - 1]}` +
        `:duration=${TRANSITION_SECONDS}:offset=${starts[index]!.toFixed(4)}[x${index}]`
    );
    previous = `x${index}`;
  }

  const overlay = stills.length;

  filters.push(
    `[${overlay}:v]format=yuva444p,fade=t=in:st=0.1:d=0.35:alpha=1,` +
      `fade=t=out:st=${wordsEnd.toFixed(3)}:d=${TRANSITION_SECONDS}:alpha=1[words]`,
    `[${previous}][words]overlay=x=0:y='if(lt(t,0.5),70*pow(1-t/0.5,3),0)'` +
      `:eof_action=pass:format=yuv444,format=yuv420p[video]`,
    `[${overlay + 1}:a]aresample=48000,afade=t=in:d=0.05,` +
      `afade=t=out:st=${(plan.totalSeconds - 1).toFixed(3)}:d=1[audio]`
  );

  return [
    ...["-hide_banner", "-loglevel", "error", "-nostdin", "-y"],
    ...["-filter_complex_threads", "1"],
    // One thread to read a still with: each thread would keep a copy of it.
    ...stills.flatMap((file) => ["-threads", "1", "-i", file]),
    ...[
      "-threads",
      "1",
      "-loop",
      "1",
      "-framerate",
      String(REEL_FPS),
      "-t",
      total,
      "-i",
      files.overlay
    ],
    // Looped, because a shop's own track can be shorter than the reel.
    ...["-stream_loop", "-1", "-i", files.music],
    ...["-filter_complex", filters.join(";"), "-map", "[video]", "-map", "[audio]", "-t", total],
    ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-profile:v", "high"],
    ...["-maxrate", "8M", "-bufsize", "16M", "-g", String(REEL_FPS * 2), "-bf", "0"],
    ...["-r", String(REEL_FPS), "-threads", "2"],
    ...["-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"],
    // Instagram asks for no edit list and the index at the front.
    ...["-use_editlist", "0", "-movflags", "+faststart", "-map_metadata", "-1"],
    ...["-f", "mp4", files.output]
  ];
}
