/**
 * The music a reel can play. Pure, because the settings page lists it too.
 *
 * Every track is CC0: a shop's reel is an advertisement, and Meta mutes or
 * removes one whose music was only licensed for personal use. Neither Facebook
 * nor Instagram lets software attach a song from its own library, which is why
 * there is no "trending" here. Sources are in `public/reel-music/LICENSE.txt`;
 * a track may only be added with a licence that allows selling things over it.
 *
 * `bpm` is what the cuts are timed to, and each file starts on a beat.
 */
export const REEL_TRACKS = [
  { bpm: 122.75, id: "phonk-drive", label: "Phonk Drive", mood: "Phonk, bold" },
  { bpm: 120.25, id: "phonk-night", label: "Phonk Night", mood: "Phonk, dark" },
  { bpm: 122.5, id: "fresh-fit", label: "Fresh Fit", mood: "Hip-hop" },
  { bpm: 121, id: "funky-pop", label: "Funky Pop", mood: "Pop, bright" },
  { bpm: 120, id: "happy-dance", label: "Happy Dance", mood: "Dance, happy" },
  { bpm: 99, id: "make-funk", label: "Make Funk", mood: "Funk" },
  { bpm: 120, id: "back-in-the-80s", label: "Back in the 80s", mood: "Disco, synth" },
  { bpm: 128, id: "roof-tops", label: "Roof Tops", mood: "Lo-fi, summer" },
  { bpm: 113.5, id: "ocean-breeze", label: "Ocean Breeze", mood: "Ukulele, soft" }
] as const;

export type ReelTrack = { bpm: number; id: string; label: string; mood: string };

/** A different track for each product. */
export const AUTO_MUSIC = "auto";
/** The shop's own upload. */
export const OWN_MUSIC = "own";

export function isReelMusic(value: string) {
  return (
    value === AUTO_MUSIC || value === OWN_MUSIC || REEL_TRACKS.some((track) => track.id === value)
  );
}

export function reelTrackUrl(id: string) {
  return `/reel-music/${id}.m4a`;
}

/**
 * The track for one product. "Different each time" is decided by the product
 * and not by chance, so the reel a seller previewed is the reel that is posted,
 * on Facebook and Instagram alike.
 */
export function pickReelTrack(music: string, productId: string): ReelTrack {
  return (
    REEL_TRACKS.find((track) => track.id === music) ??
    REEL_TRACKS[seedOf(productId) % REEL_TRACKS.length]!
  );
}

/** A small stable number from an id (FNV-1a). */
export function seedOf(value: string) {
  let hash = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  }

  return hash;
}
