"use client";

import { useActionState, useEffect, useState } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import {
  saveSocialPostingSettingsAction,
  type SocialActionState
} from "../social-accounts.actions";
import {
  buildCaption,
  CAPTION_PLACEHOLDERS,
  CAPTION_PRESETS,
  normalizeHashtags,
  type CaptionProduct
} from "../social-caption";
import {
  SOCIAL_PLATFORM_DEFINITIONS,
  SOCIAL_PLATFORMS,
  type SocialPlatform
} from "../social-platforms";
import { POST_DELAY_OPTIONS, type SocialPostingSettings } from "../social-posting.schema";
import { ReelSettingsFields } from "./reel-settings-fields";

const initialState: SocialActionState = { status: "idle" };
const inputClass =
  "w-full rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-sm font-normal text-[#292a34] outline-none placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10";
const chipClass =
  "rounded-md border border-[#e5e3f1] bg-[#fafaff] px-2.5 py-1.5 text-[11px] text-[#6d3cf5] transition hover:bg-[#f3f0ff]";

const DELAY_LABELS: Record<(typeof POST_DELAY_OPTIONS)[number], string> = {
  0: "Right away",
  10: "After 10 minutes",
  30: "After 30 minutes",
  60: "After 1 hour",
  180: "After 3 hours"
};

/** The switch, the wait, and the caption with a live preview built by the sender's own code. */
export function SocialPostingSettingsForm({
  canManage,
  preview,
  settings
}: {
  canManage: boolean;
  preview: CaptionProduct;
  settings: SocialPostingSettings;
}) {
  const [state, formAction, isPending] = useActionState(
    saveSocialPostingSettingsAction,
    initialState
  );
  const { openUpgrade } = useUpgradePrompt();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [template, setTemplate] = useState(settings.captionTemplate);
  const [hashtags, setHashtags] = useState(settings.hashtags);
  const [platform, setPlatform] = useState<SocialPlatform>("FACEBOOK");
  const caption = buildCaption({
    platform,
    product: { ...preview, hashtags: normalizeHashtags(hashtags) },
    template
  });

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  return (
    <form
      action={formAction}
      className="grid items-start gap-5 lg:grid-cols-2"
      // React empties a form once its action ends, which would untick what was just saved.
      onReset={(event) => event.preventDefault()}
    >
      <fieldset
        className="m-0 grid min-w-0 gap-5 rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]"
        disabled={!canManage}
      >
        <label className="flex items-start gap-3 rounded-lg border border-[#ececf5] bg-[#fafaff] px-4 py-3.5">
          <input
            checked={enabled}
            className="mt-0.5 h-4 w-4 accent-[#7c3aed]"
            name="enabled"
            onChange={(event) => setEnabled(event.target.checked)}
            type="checkbox"
          />
          <span className="grid gap-1">
            <span className="text-sm font-semibold text-[#20212a]">
              Post new products automatically
            </span>
            <span className="text-xs leading-5 text-[#85869a]">
              {enabled
                ? "Each new product goes to the accounts with Auto-post ticked, once, as soon as it is Active and Public."
                : "Nothing is posted by itself. You can still share a product from its edit page."}
            </span>
          </span>
        </label>

        <label className="grid gap-1.5 text-sm font-medium text-[#292a34]">
          When
          <select
            className={`${inputClass} h-11`}
            defaultValue={settings.delayMinutes}
            name="delayMinutes"
          >
            {POST_DELAY_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {DELAY_LABELS[minutes]}
              </option>
            ))}
          </select>
          <span className="text-xs font-normal leading-5 text-[#85869a]">
            Counted from creating the product. A wait leaves time to fix a typo or a price.
          </span>
          <FieldError message={state.fieldErrors?.delayMinutes} />
        </label>

        <ReelSettingsFields
          error={state.fieldErrors?.postAs ?? state.fieldErrors?.reelMusic}
          key={settings.reelMusicFile}
          settings={settings}
        />

        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-medium text-[#292a34]" htmlFor="social-caption-template">
              Caption
            </label>
            <span className="flex gap-2">
              <button
                className={chipClass}
                onClick={() => setTemplate(CAPTION_PRESETS.bn)}
                type="button"
              >
                বাংলা
              </button>
              <button
                className={chipClass}
                onClick={() => setTemplate(CAPTION_PRESETS.en)}
                type="button"
              >
                English
              </button>
            </span>
          </div>
          <textarea
            className={`${inputClass} h-52 resize-y py-3 leading-6`}
            id="social-caption-template"
            name="captionTemplate"
            onChange={(event) => setTemplate(event.target.value)}
            required
            value={template}
          />
          <div className="flex flex-wrap gap-2">
            {CAPTION_PLACEHOLDERS.map((name) => (
              <button
                className={`${chipClass} font-mono`}
                key={name}
                onClick={() => setTemplate((current) => `${current}{${name}}`)}
                type="button"
              >
                {`{${name}}`}
              </button>
            ))}
          </div>
          <p className="m-0 text-xs leading-5 text-[#85869a]">
            A line is left out when the product has nothing to fill it. A product with its own
            Social Caption uses that instead.
          </p>
          <FieldError message={state.fieldErrors?.captionTemplate} />
        </div>

        <label className="grid gap-1.5 text-sm font-medium text-[#292a34]">
          Hashtags
          <input
            className={`${inputClass} h-11`}
            name="hashtags"
            onChange={(event) => setHashtags(event.target.value)}
            placeholder="#fashion #dhaka #onlineshopping"
            type="text"
            value={hashtags}
          />
          <FieldError message={state.fieldErrors?.hashtags} />
        </label>

        {canManage ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              className="h-11 rounded-lg bg-[#7548f5] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#6436e8] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={isPending}
              type="submit"
            >
              {isPending ? "Saving…" : "Save"}
            </button>
            {state.message && !state.lockedFeature ? (
              <p
                aria-live="polite"
                className={`m-0 text-sm ${state.status === "error" ? "text-[#b3273f]" : "text-[#119c73]"}`}
              >
                {state.message}
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>

      <section className="grid min-w-0 gap-4 rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold text-[#20212a]">Preview</h3>
          <select
            aria-label="Platform to preview"
            className="h-9 rounded-lg border border-[#e5e3f1] bg-white px-2.5 text-xs text-[#292a34]"
            onChange={(event) => setPlatform(event.target.value as SocialPlatform)}
            value={platform}
          >
            {SOCIAL_PLATFORMS.map((name) => (
              <option key={name} value={name}>
                {SOCIAL_PLATFORM_DEFINITIONS[name].label}
              </option>
            ))}
          </select>
        </div>
        <p className="m-0 whitespace-pre-wrap break-words rounded-lg bg-[#fafaff] px-4 py-4 text-sm leading-6 text-[#30313d]">
          {caption}
        </p>
        <p className="m-0 text-xs leading-5 text-[#85869a]">
          Shortened by itself where a platform allows less. The price and link are kept.
          {SOCIAL_PLATFORM_DEFINITIONS[platform].linkInCaption
            ? ""
            : " The link is attached to the pin instead of written in it."}
        </p>
      </section>
    </form>
  );
}

function FieldError({ message }: { message: string | undefined }) {
  return message ? <span className="text-xs font-normal text-[#b3273f]">{message}</span> : null;
}
