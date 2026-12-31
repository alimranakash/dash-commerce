"use client";

import { ExternalLink } from "lucide-react";
import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode
} from "react";
import { copyToClipboard } from "../../../lib/clipboard";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import {
  removeSocialAppKeysAction,
  saveSocialAppKeysAction,
  saveVerificationFileAction,
  type SocialActionState
} from "../social-accounts.actions";
import { SOCIAL_APP_GUIDES, type GuideLanguage, type GuideStep } from "../social-app-guides";
import type { SocialAppView } from "../social-apps.service";

type CopyValues = Record<NonNullable<GuideStep["copy"]>, string>;

const cardClass =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";
const plainButtonClass =
  "inline-flex h-9 shrink-0 items-center rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-xs font-semibold text-[#555762] transition hover:bg-[#fafaff] disabled:opacity-60";
const primaryButtonClass =
  "inline-flex h-11 items-center rounded-lg bg-[#7547f8] px-5 text-sm font-semibold text-white transition hover:bg-[#6838ec] disabled:opacity-60";
const inputClass =
  "h-11 w-full rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-sm font-normal text-[#292a34] outline-none placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10";

const idle: SocialActionState = { status: "idle" };

/** The guide and the two boxes it leads to, for a shop making its own app. */
export function SocialAppSetup({
  app,
  canManage,
  connectLinks,
  copyValues
}: {
  app: SocialAppView;
  canManage: boolean;
  connectLinks: Array<{ href: string; label: string }>;
  copyValues: CopyValues;
}) {
  const guide = SOCIAL_APP_GUIDES[app.provider];
  const [language, setLanguage] = useState<GuideLanguage>("bn");
  const ready = app.secretHint !== null;

  return (
    <div className="grid gap-4">
      <section className={`grid gap-4 ${cardClass}`} lang={language}>
        <div className="flex flex-wrap items-center gap-3">
          <a
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#7c3aed] bg-white px-4 text-sm font-semibold text-[#6d3cf5] hover:bg-[#f7f3ff]"
            href={guide.site}
            rel="noreferrer"
            target="_blank"
          >
            {language === "bn" ? `${guide.siteLabel} খুলুন` : `Open ${guide.siteLabel}`}
            <ExternalLink aria-hidden="true" className="h-4 w-4" />
          </a>
          <div className="ml-auto flex gap-2">
            {(["bn", "en"] as const).map((option) => (
              <button
                aria-pressed={language === option}
                className={`${plainButtonClass} ${
                  language === option ? "border-[#7c3aed] text-[#6d3cf5]" : ""
                }`}
                key={option}
                onClick={() => setLanguage(option)}
                type="button"
              >
                {option === "bn" ? "বাংলা" : "English"}
              </button>
            ))}
          </div>
        </div>

        <p className="m-0 text-sm leading-6 text-[#555762]">{guide.about[language]}</p>
        {guide.warning ? (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
            {guide.warning[language]}
          </p>
        ) : null}

        <ol className="m-0 grid list-none gap-5 p-0">
          {guide.steps.map((step, index) => (
            <li className="flex gap-3" key={step.words.en}>
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#f2edff] text-xs font-semibold text-[#6d3cf5]">
                {index + 1}
              </span>
              <div className="grid min-w-0 flex-1 gap-2">
                <p className="m-0 text-sm leading-7 text-[#30313d]">{step.words[language]}</p>
                {step.copy ? <CopyBox value={copyValues[step.copy]} /> : null}
                {step.upload && canManage ? <VerificationFileForm /> : null}
              </div>
            </li>
          ))}
        </ol>
        <p className="m-0 text-xs leading-5 text-[#85869a]">
          {language === "bn"
            ? "Platform-গুলো মাঝে মাঝে menu-র নাম বদলায়। হুবহু না মিললে কাছাকাছি নামটা খুঁজুন।"
            : "Platforms rename their menus from time to time. If a name does not match, look for the closest one."}
        </p>
      </section>

      {canManage ? (
        <KeysForm app={app} connectLinks={ready ? connectLinks : []} ready={ready} />
      ) : (
        <p className={`m-0 text-sm text-[#555762] ${cardClass}`}>
          Only the store owner or an admin can enter the keys.
        </p>
      )}
    </div>
  );
}

function KeysForm({
  app,
  connectLinks,
  ready
}: {
  app: SocialAppView;
  connectLinks: Array<{ href: string; label: string }>;
  ready: boolean;
}) {
  const guide = SOCIAL_APP_GUIDES[app.provider];
  const [state, submit, saving] = useSubmit(saveSocialAppKeysAction.bind(null, app.provider));
  const [removing, startRemoving] = useTransition();

  return (
    <form className={`grid gap-4 ${cardClass}`} onSubmit={submit}>
      <h2 className="m-0 text-base font-semibold text-[#20212a]">Your {guide.label} keys</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field error={state.fieldErrors?.appId} label={guide.idLabel}>
          <input
            autoComplete="off"
            className={inputClass}
            defaultValue={app.appId}
            key={app.appId}
            name="appId"
            required
          />
        </Field>
        <Field error={state.fieldErrors?.appSecret} label={guide.secretLabel}>
          <input
            autoComplete="new-password"
            className={inputClass}
            key={app.secretHint}
            name="appSecret"
            placeholder={app.secretHint ? `Saved (${app.secretHint}). Leave empty to keep it` : ""}
            required={!ready}
            type="password"
          />
        </Field>
        {app.provider === "meta" ? (
          <Field
            error={state.fieldErrors?.loginConfigId}
            hint="Only if Facebook asks you to use one."
            label="Login configuration ID (optional)"
          >
            <input
              autoComplete="off"
              className={inputClass}
              defaultValue={app.loginConfigId}
              inputMode="numeric"
              key={app.loginConfigId}
              name="loginConfigId"
            />
          </Field>
        ) : null}
      </div>
      <Message state={state} />
      <div className="flex flex-wrap items-center gap-3">
        <button className={primaryButtonClass} disabled={saving} type="submit">
          {saving ? "Checking…" : "Save"}
        </button>
        {connectLinks.map((link) => (
          // A plain link: Next would prefetch a Link, starting a sign-in by itself.
          <a
            className="inline-flex h-11 items-center rounded-lg border border-[#7c3aed] bg-white px-5 text-sm font-semibold text-[#6d3cf5] hover:bg-[#f7f3ff]"
            href={link.href}
            key={link.href}
          >
            {link.label}
          </a>
        ))}
        {app.appId ? (
          <button
            className={`${plainButtonClass} ml-auto`}
            disabled={removing}
            onClick={() => {
              if (
                window.confirm(
                  `Remove these keys? Posting to ${guide.label} stops until you add keys and connect again.`
                )
              ) {
                startRemoving(async () => {
                  await removeSocialAppKeysAction(app.provider);
                });
              }
            }}
            type="button"
          >
            {removing ? "Removing…" : "Remove keys"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

function VerificationFileForm() {
  const [state, submit, saving] = useSubmit(saveVerificationFileAction);

  return (
    <form className="flex flex-wrap items-center gap-3" onSubmit={submit}>
      <input
        accept=".txt,text/plain"
        aria-label="TikTok's .txt file"
        className="min-w-0 text-xs text-[#555762]"
        name="file"
        required
        type="file"
      />
      <button className={plainButtonClass} disabled={saving} type="submit">
        {saving ? "Uploading…" : "Upload"}
      </button>
      <Message state={state} />
    </form>
  );
}

/** Not `action={…}`: React empties the form afterwards, refused or not. */
function useSubmit(
  action: (state: SocialActionState, formData: FormData) => Promise<SocialActionState>
) {
  const [state, run, pending] = useActionState(action, idle);
  const { openUpgrade } = useUpgradePrompt();

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    const data = new FormData(event.currentTarget);

    event.preventDefault();
    startTransition(() => run(data));
  };

  return [state, submit, pending] as const;
}

function Message({ state }: { state: SocialActionState }) {
  return state.message && !state.lockedFeature ? (
    <p
      className={`m-0 text-sm ${state.status === "error" ? "text-rose-700" : "text-emerald-700"}`}
      role="status"
    >
      {state.message}
    </p>
  ) : null;
}

function Field({
  children,
  error,
  hint,
  label
}: {
  children: ReactNode;
  error?: string | undefined;
  hint?: string;
  label: string;
}) {
  return (
    <label className="grid content-start gap-1.5 text-sm font-medium text-[#292a34]">
      {label}
      {children}
      {hint ? <span className="text-xs font-normal text-[#85869a]">{hint}</span> : null}
      {error ? <span className="text-xs font-normal text-rose-700">{error}</span> : null}
    </label>
  );
}

function CopyBox({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 break-all rounded-lg bg-[#fafaff] px-3.5 py-2.5 text-xs leading-5 text-[#30313d]">
        {value}
      </code>
      <button
        className={plainButtonClass}
        onClick={async () => setCopied(await copyToClipboard(value))}
        type="button"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
