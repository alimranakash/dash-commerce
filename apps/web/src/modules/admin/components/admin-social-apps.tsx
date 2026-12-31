"use client";

import { ExternalLink } from "lucide-react";
import { startTransition, useActionState, useState, useTransition } from "react";
import { copyToClipboard } from "../../../lib/clipboard";
import type { SocialAppView } from "../../social-posting/social-apps.service";
import type { SocialOAuthProvider } from "../../social-posting/social-platforms";
import {
  removeSocialAppAction,
  saveSocialAppAction,
  type SocialAppState
} from "../admin-social.actions";

type Guide = {
  idLabel: string;
  label: string;
  secretLabel: string;
  site: string;
  siteLabel: string;
  steps: string[];
};

/** Each platform's own words for its fields, so they can be matched up on its site. */
const GUIDES: Record<SocialOAuthProvider, Guide> = {
  meta: {
    idLabel: "App ID",
    label: "Facebook + Instagram",
    secretLabel: "App secret",
    site: "https://developers.facebook.com/apps",
    siteLabel: "Meta for Developers",
    steps: [
      "Create a Business app and add Facebook Login.",
      "Paste the redirect address below into Valid OAuth Redirect URIs.",
      "Copy the App ID and App secret from App settings > Basic.",
      "Complete business verification and App Review for the permissions below. Until then only people with a role on the app can connect."
    ]
  },
  pinterest: {
    idLabel: "App ID",
    label: "Pinterest",
    secretLabel: "App secret key",
    site: "https://developers.pinterest.com/apps/",
    siteLabel: "Pinterest Developers",
    steps: [
      "Create an app and add the redirect address below to it.",
      "Copy its App ID and App secret key.",
      "Ask for Standard access. With Trial access, pins are visible only to the account that made them."
    ]
  },
  threads: {
    idLabel: "Threads app ID",
    label: "Threads",
    secretLabel: "Threads app secret",
    site: "https://developers.facebook.com/apps",
    siteLabel: "Meta for Developers",
    steps: [
      "Create an app with the Threads use case and add the redirect address below to it.",
      "Copy the Threads app ID and Threads app secret. They are not the same as the app's main ones.",
      "Complete App Review for the permissions below. Until then only testers can connect."
    ]
  },
  tiktok: {
    idLabel: "Client key",
    label: "TikTok",
    secretLabel: "Client secret",
    site: "https://developers.tiktok.com/apps",
    siteLabel: "TikTok for Developers",
    steps: [
      "Create an app and add Login Kit and the Content Posting API.",
      "Paste the redirect address below into Login Kit.",
      "Verify this website's domain there, or TikTok will not download the photos.",
      "Copy the Client key and Client secret, then submit the app for review."
    ]
  }
};

const inputClass =
  "mt-2 h-11 w-full rounded-lg border border-[#e4e3ee] bg-white px-3.5 text-sm text-[#30313d] outline-none transition placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-4 focus:ring-[#7c3aed]/10";
const labelClass = "block text-sm font-semibold text-[#20212c]";
const plainButtonClass =
  "inline-flex h-9 shrink-0 items-center rounded-lg border border-[#e4e3ee] bg-white px-3.5 text-xs font-semibold text-[#565762] hover:bg-[#f7f7fa] disabled:opacity-60";

const idle: SocialAppState = { status: "idle" };

export function AdminSocialApps({
  apps,
  canStoreSecrets
}: {
  apps: SocialAppView[];
  canStoreSecrets: boolean;
}) {
  return (
    <div className="grid gap-4">
      {!canStoreSecrets ? (
        <p className="m-0 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Secrets cannot be saved yet, because this server has no encryption key. Set{" "}
          <b>COURIER_CREDENTIALS_KEY</b> to a 32-byte base64 value in its <b>.env</b> and restart.
        </p>
      ) : null}
      {apps.map((app) => (
        <AppCard app={app} key={app.provider} />
      ))}
    </div>
  );
}

function AppCard({ app }: { app: SocialAppView }) {
  const guide = GUIDES[app.provider];
  const ready = app.secretHint !== null;
  const [saved, save, saving] = useActionState(saveSocialAppAction, idle);
  const [removed, setRemoved] = useState(idle);
  const [removing, startRemoving] = useTransition();
  const [copied, setCopied] = useState(false);
  // Whichever happened last is the one worth showing.
  const state = removed.status === "idle" ? saved : removed;

  return (
    <section className="grid gap-4 rounded-xl border border-[#ececf5] bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="m-0 text-base font-semibold text-[#20212c]">{guide.label}</h3>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            ready ? "bg-[#edfbf5] text-[#177356]" : "bg-[#f0f0f3] text-[#555762]"
          }`}
        >
          {ready ? "Ready" : "Not set up"}
        </span>
        <a
          className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-[#6d3cf5]"
          href={guide.site}
          rel="noreferrer"
          target="_blank"
        >
          {guide.siteLabel}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <details open={!ready}>
        <summary className="cursor-pointer text-sm font-semibold text-[#565762]">
          How to get the keys
        </summary>
        <ol className="m-0 mt-3 grid list-decimal gap-1.5 pl-5 text-sm leading-6 text-[#565762]">
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="m-0 mt-3 break-words text-xs leading-5 text-[#74758a]">
          Permissions: {app.scopes.join(", ")}
        </p>
      </details>

      <div>
        <span className={labelClass}>Redirect address</span>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-[#f7f7fa] px-3.5 py-2.5 text-xs text-[#30313d]">
            {app.redirectUri}
          </code>
          <button
            className={plainButtonClass}
            onClick={async () => setCopied(await copyToClipboard(app.redirectUri))}
            type="button"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      <form
        className="grid gap-4"
        // Not `action={save}`: React empties the form afterwards, refused or not.
        onSubmit={(event) => {
          const data = new FormData(event.currentTarget);

          event.preventDefault();
          setRemoved(idle);
          startTransition(() => save(data));
        }}
      >
        <input name="provider" type="hidden" value={app.provider} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            {guide.idLabel}
            <input
              autoComplete="off"
              className={inputClass}
              defaultValue={app.appId}
              key={app.appId}
              name="appId"
              required
            />
          </label>
          <label className={labelClass}>
            {guide.secretLabel}
            <input
              autoComplete="new-password"
              className={inputClass}
              key={app.secretHint}
              name="appSecret"
              placeholder={
                app.secretHint ? `Saved (${app.secretHint}). Leave empty to keep it` : ""
              }
              required={!ready}
              type="password"
            />
          </label>
          {app.provider === "meta" ? (
            <label className={labelClass}>
              Login configuration ID (optional)
              <input
                autoComplete="off"
                className={inputClass}
                defaultValue={app.loginConfigId}
                inputMode="numeric"
                key={app.loginConfigId}
                name="loginConfigId"
              />
              <span className="mt-1 block text-xs font-normal text-[#74758a]">
                Only if the app uses Facebook Login for Business.
              </span>
            </label>
          ) : null}
        </div>

        {state.message ? (
          <p
            className={`m-0 rounded-lg px-3 py-2 text-sm ${
              state.status === "error"
                ? "bg-[#fff0f2] text-[#a43b4d]"
                : "bg-[#edfbf5] text-[#177356]"
            }`}
            role="status"
          >
            {state.message}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            className="h-11 rounded-lg bg-[#7c3aed] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#6d28d9] disabled:opacity-60"
            disabled={saving}
            type="submit"
          >
            {saving ? "Saving..." : "Save"}
          </button>
          {app.appId ? (
            <button
              className={plainButtonClass}
              disabled={removing}
              onClick={() => {
                if (
                  window.confirm(
                    `Remove the ${guide.label} app? Every seller's ${guide.label} posting stops until they connect again.`
                  )
                ) {
                  startRemoving(async () => setRemoved(await removeSocialAppAction(app.provider)));
                }
              }}
              type="button"
            >
              {removing ? "Removing..." : "Remove"}
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
