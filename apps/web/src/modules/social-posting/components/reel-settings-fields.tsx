"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AUTO_MUSIC, OWN_MUSIC, REEL_TRACKS, reelTrackUrl } from "../reels/reel-music";
import { POST_AS_OPTIONS, type PostAs } from "../social-platforms";
import type { SocialPostingSettings } from "../social-posting.schema";

const POST_AS_LABELS: Record<PostAs, string> = {
  BOTH: "Photos and a reel",
  PHOTOS: "Photos only",
  REEL: "A reel only"
};

/** What Facebook and Instagram get, and the music a reel plays. */
export function ReelSettingsFields({
  error,
  settings
}: {
  error: string | undefined;
  settings: SocialPostingSettings;
}) {
  const [postAs, setPostAs] = useState(settings.postAs);
  const [music, setMusic] = useState(settings.reelMusic);
  const [picked, setPicked] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => player.current?.pause(), []);

  function toggle(id: string, url: string) {
    player.current?.pause();

    if (playing === id) {
      setPlaying(null);
      return;
    }

    const audio = new Audio(url);

    audio.onended = () => setPlaying(null);
    player.current = audio;
    setPlaying(id);
    audio.play().catch(() => setPlaying(null));
  }

  const choices = [
    { detail: "A different track for each product", id: AUTO_MUSIC, label: "Automatic", url: null },
    {
      detail: settings.reelMusicName ?? "Upload a file",
      id: OWN_MUSIC,
      label: "My own music",
      url: settings.reelMusicFile ? `/${settings.reelMusicFile}` : null
    },
    ...REEL_TRACKS.map((track) => ({
      detail: track.mood,
      id: track.id as string,
      label: track.label as string,
      url: reelTrackUrl(track.id)
    }))
  ];

  return (
    <div className="grid gap-3">
      <input name="postAs" type="hidden" value={postAs} />
      <input name="reelMusic" type="hidden" value={music} />
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-2 p-0 text-sm font-medium text-[#292a34]">
          Facebook and Instagram get
        </legend>
        <div className="flex flex-wrap gap-2">
          {POST_AS_OPTIONS.map((value) => (
            <label
              className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${value === postAs ? "border-[#7c3aed] bg-[#f7f3ff] text-[#5b31db]" : "border-[#e5e3f1] bg-white text-[#30313d]"}`}
              key={value}
            >
              <input
                checked={value === postAs}
                className="accent-[#7c3aed]"
                name="postAsChoice"
                onChange={() => setPostAs(value)}
                type="radio"
              />
              {POST_AS_LABELS[value]}
            </label>
          ))}
        </div>
        <p className="m-0 text-xs leading-5 text-[#85869a]">
          A reel is a short video made from the product&apos;s photos, with its name, price and
          music. Other platforms always get the photos.
        </p>
      </fieldset>

      {postAs === "PHOTOS" ? null : (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-sm font-medium text-[#292a34]">Music in the reel</legend>
          <ul className="m-0 grid max-h-[308px] list-none gap-0 overflow-y-auto rounded-lg border border-[#e5e3f1] p-0">
            {choices.map((choice) => (
              <li
                className={`flex items-center gap-2 border-b border-[#f4f4f9] px-3 last:border-b-0 ${choice.id === music ? "bg-[#f7f3ff]" : ""}`}
                key={choice.id}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2.5 text-sm text-[#30313d]">
                  <input
                    checked={choice.id === music}
                    className="accent-[#7c3aed]"
                    name="reelMusicChoice"
                    onChange={() => setMusic(choice.id)}
                    type="radio"
                  />
                  <span className="shrink-0">{choice.label}</span>
                  <span className="truncate text-xs text-[#85869a]">{choice.detail}</span>
                </label>
                {choice.url ? (
                  <button
                    aria-label={
                      playing === choice.id ? `Stop ${choice.label}` : `Play ${choice.label}`
                    }
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#e5e3f1] bg-white text-[#6d3cf5] hover:bg-[#f3f0ff]"
                    onClick={() => toggle(choice.id, choice.url!)}
                    type="button"
                  >
                    {playing === choice.id ? (
                      <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                    ) : (
                      <Play aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>

          {music === OWN_MUSIC ? (
            <div className="grid gap-2 rounded-lg border border-[#ececf5] bg-[#fafaff] px-4 py-3.5">
              <label className="grid gap-1.5 text-sm text-[#292a34]">
                {settings.reelMusicFile ? "Replace it with another file" : "Music file"}
                <input
                  accept=".mp3,.m4a,.wav,audio/*"
                  className="w-full text-sm text-[#555762] file:mr-3 file:rounded-md file:border file:border-solid file:border-[#e5e3f1] file:bg-white file:px-3 file:py-1.5 file:text-[#6d3cf5]"
                  name="reelMusicFile"
                  onChange={(event) => setPicked(Boolean(event.target.files?.length))}
                  required={!settings.reelMusicFile}
                  type="file"
                />
                <span className="text-xs leading-5 text-[#85869a]">
                  MP3, M4A or WAV, up to 7 MB. The first 30 seconds are used.
                </span>
              </label>
              {picked || !settings.reelMusicFile ? (
                <label className="flex items-start gap-2 text-xs leading-5 text-[#555762]">
                  <input
                    className="mt-1 accent-[#7c3aed]"
                    name="reelMusicRights"
                    required
                    type="checkbox"
                  />
                  I have the right to use this music in an advertisement.
                </label>
              ) : null}
            </div>
          ) : null}
          {error ? <span className="text-xs text-[#b3273f]">{error}</span> : null}
          <p className="m-0 text-xs leading-5 text-[#85869a]">
            These tracks are free to use in adverts. Facebook and Instagram do not let any app add a
            trending song. To use one, download the reel from the product&apos;s edit page and post
            it from their app.
          </p>
        </fieldset>
      )}
    </div>
  );
}
