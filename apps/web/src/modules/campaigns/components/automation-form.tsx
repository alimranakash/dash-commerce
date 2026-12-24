"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { AudienceRules } from "../audience.schema";
import type { AutomationActionState } from "../automation.actions";
import { AUTOMATION_FREQUENCY_LABELS, type AutomationFrequency } from "../automation.schedule";
import { AUTOMATION_FREQUENCIES } from "../automation.schema";
import { CAMPAIGN_PLACEHOLDERS } from "../campaign-message";
import { countSmsSegments } from "../campaign.schema";
import { AudienceRuleBuilder } from "./audience-rule-builder";
import type {
  CampaignAudienceOption,
  CampaignCouponOption,
  CampaignTemplateOption
} from "./campaign-form";

export type AutomationFormValue = {
  audienceId: string | null;
  body: string;
  couponId: string | null;
  enabled: boolean;
  frequency: AutomationFrequency;
  name: string;
  rules: AudienceRules;
  /** The first run, as `<input type="datetime-local">` holds it, in the store's time. */
  startsAt: string;
};

type AutomationFormProps = {
  action: (state: AutomationActionState, formData: FormData) => Promise<AutomationActionState>;
  audiences: CampaignAudienceOption[];
  automation: AutomationFormValue;
  cancelHref: string;
  coupons: CampaignCouponOption[];
  currency: string;
  heading: string;
  /** Settings > SMS master switch. Off means a switched-on automation still sends nothing. */
  smsEnabled: boolean;
  templates: CampaignTemplateOption[];
  timeZone: string;
};

const initialState: AutomationActionState = { status: "idle" };

/** Sentinel for "not a saved audience". */
const CUSTOM_AUDIENCE = "__custom__";

const FREQUENCY_HINTS: Record<AutomationFrequency, string> = {
  EVERY_3_DAYS: "Good for due reminders",
  MONTHLY: "Same day each month",
  WEEKLY: "Same weekday and time"
};

export function AutomationForm({
  action,
  audiences,
  automation,
  cancelHref,
  coupons,
  currency,
  heading,
  smsEnabled,
  templates,
  timeZone
}: AutomationFormProps) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const { openUpgrade } = useUpgradePrompt();
  const [audienceId, setAudienceId] = useState(automation.audienceId ?? CUSTOM_AUDIENCE);
  const [body, setBody] = useState(automation.body);
  const [frequency, setFrequency] = useState<AutomationFrequency>(automation.frequency);
  const [enabled, setEnabled] = useState(automation.enabled);
  const [templateId, setTemplateId] = useState("");

  const usingSavedAudience = audienceId !== CUSTOM_AUDIENCE;
  const selectedAudience = audiences.find((option) => option.id === audienceId);
  const { limit, segments, unicode } = countSmsSegments(body);
  const quotesDue = body.includes("{{due_amount}}");

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  function applyTemplate(id: string) {
    setTemplateId(id);

    const template = templates.find((option) => option.id === id);

    if (!template) {
      return;
    }

    if (
      body.trim() &&
      !window.confirm("Replace the message you have written with this template?")
    ) {
      setTemplateId("");
      return;
    }

    setBody(template.body);
  }

  return (
    <form action={formAction} className="grid gap-5">
      {usingSavedAudience ? <input name="audienceId" type="hidden" value={audienceId} /> : null}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="m-0 text-[1.65rem] font-semibold leading-tight">{heading}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="inline-flex h-11 items-center rounded-lg border border-[#e5e3f1] px-4 text-sm font-medium text-[#555762] transition hover:bg-[#f7f7fb]"
            href={cancelHref}
          >
            Cancel
          </Link>
          <button
            className="h-11 rounded-lg bg-[#7548f5] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#6436e8] disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isPending}
            type="submit"
          >
            {isPending ? "Saving…" : "Save automation"}
          </button>
        </div>
      </div>

      {state.status === "error" && !state.lockedFeature ? (
        <p
          aria-live="polite"
          className="m-0 rounded-lg border border-[#f5c9d0] bg-[#fdf2f4] px-4 py-3 text-sm text-[#b3273f]"
        >
          {state.message}
        </p>
      ) : null}

      {!smsEnabled ? (
        <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          SMS is switched off for your store, so automations will not send anything until you turn
          it on in{" "}
          <Link className="font-semibold underline" href="/dashboard/settings/sms">
            Settings &gt; SMS
          </Link>
          .
        </p>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="grid gap-5">
          <Card title="Message">
            <Field errors={state.fieldErrors} label="Automation name" name="name">
              <input
                className={inputClass}
                defaultValue={automation.name}
                name="name"
                placeholder="Due reminder"
                required
                type="text"
              />
            </Field>

            {templates.length > 0 ? (
              <Field errors={state.fieldErrors} label="Start from a template" name="templateId">
                <select
                  className={inputClass}
                  onChange={(event) => applyTemplate(event.target.value)}
                  value={templateId}
                >
                  <option value="">Write from scratch</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            <Field
              errors={state.fieldErrors}
              hint={`${body.length} characters · ${segments} SMS ${segments === 1 ? "segment" : "segments"} each${unicode ? ` · non-Latin text, ${limit} per segment` : ""}`}
              label="Message"
              name="body"
            >
              <textarea
                className={`${inputClass} h-36 resize-y py-3`}
                name="body"
                onChange={(event) => setBody(event.target.value)}
                placeholder="Dear {{name}}, you have a due of {{due_amount}} at {{store_name}}."
                required
                value={body}
              />
            </Field>

            <div className="flex flex-wrap gap-2">
              {CAMPAIGN_PLACEHOLDERS.map((placeholder) => (
                <button
                  className="rounded-md border border-[#e5e3f1] bg-[#fafaff] px-2.5 py-1.5 font-mono text-[11px] text-[#6d3cf5] transition hover:bg-[#f3f0ff]"
                  key={placeholder}
                  onClick={() => setBody((current) => `${current}{{${placeholder}}}`)}
                  type="button"
                >
                  {`{{${placeholder}}}`}
                </button>
              ))}
            </div>
            {quotesDue ? (
              <p className="m-0 text-xs leading-5 text-[#85869a]">
                <code className="font-mono text-[#6d3cf5]">{"{{due_amount}}"}</code> is each
                customer&apos;s unpaid balance on completed sales at the moment the message is sent.
                It only goes to customers who still owe: anyone who has paid by then is skipped.
              </p>
            ) : null}

            <Field errors={state.fieldErrors} label="Attach a coupon" name="couponId">
              <select
                className={inputClass}
                defaultValue={automation.couponId ?? ""}
                name="couponId"
              >
                <option value="">No coupon</option>
                {coupons.map((coupon) => (
                  <option key={coupon.id} value={coupon.id}>
                    {coupon.code}
                  </option>
                ))}
              </select>
            </Field>
          </Card>

          <Card title="Schedule">
            <fieldset className="m-0 grid gap-2 border-0 p-0">
              <legend className="mb-2 text-sm font-medium text-[#292a34]">How often</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {AUTOMATION_FREQUENCIES.map((option) => (
                  <label
                    className={`grid cursor-pointer gap-0.5 rounded-lg border px-3.5 py-3 text-sm transition ${frequency === option ? "border-[#7c3aed] bg-[#f7f3ff] text-[#5b31db]" : "border-[#e5e3f1] bg-white text-[#30313d] hover:bg-[#fafaff]"}`}
                    key={option}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <input
                        checked={frequency === option}
                        className="accent-[#7c3aed]"
                        name="frequency"
                        onChange={() => setFrequency(option)}
                        type="radio"
                        value={option}
                      />
                      {AUTOMATION_FREQUENCY_LABELS[option]}
                    </span>
                    <span className="pl-5 text-[11px] text-[#85869a]">
                      {FREQUENCY_HINTS[option]}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <Field
              errors={state.fieldErrors}
              hint={`Your store's time (${timeZone}). Every later message goes out at this same time.`}
              label="First message"
              name="startsAt"
            >
              <input
                className={inputClass}
                defaultValue={automation.startsAt}
                name="startsAt"
                required
                type="datetime-local"
              />
            </Field>

            <label className="flex items-start gap-3 rounded-lg border border-[#ececf5] bg-[#fafaff] px-4 py-3.5">
              <input
                checked={enabled}
                className="mt-0.5 h-4 w-4 accent-[#7c3aed]"
                name="enabled"
                onChange={(event) => setEnabled(event.target.checked)}
                type="checkbox"
              />
              <span className="grid gap-1">
                <span className="text-sm font-semibold text-[#20212a]">Switch on</span>
                <span className="text-xs leading-5 text-[#85869a]">
                  {enabled
                    ? "Messages go out on their own from the first message onwards. Each one counts against your monthly SMS allowance."
                    : "Saved but off: nothing is sent until you switch it on."}
                </span>
              </span>
            </label>
          </Card>
        </div>

        <Card title="Who gets it">
          <Field errors={state.fieldErrors} label="Customers" name="audienceId">
            <select
              className={inputClass}
              onChange={(event) => setAudienceId(event.target.value)}
              value={audienceId}
            >
              <option value={CUSTOM_AUDIENCE}>Custom rules for this automation</option>
              {audiences.map((audience) => (
                <option key={audience.id} value={audience.id}>
                  {audience.name}
                </option>
              ))}
            </select>
          </Field>

          {usingSavedAudience ? (
            <div className="grid gap-2 rounded-lg border border-[#ececf5] bg-[#fafaff] px-4 py-4">
              <p className="m-0 text-sm text-[#30313d]">{selectedAudience?.summary}</p>
              <p className="m-0 text-xs text-[#85869a]">
                Each run follows this saved audience as it is on the day. If the audience is
                deleted, the automation stops sending until you choose again.
              </p>
            </div>
          ) : (
            <AudienceRuleBuilder currency={currency} value={automation.rules} />
          )}
          {state.fieldErrors?.rules ? (
            <p className="m-0 text-xs text-[#b3273f]">{state.fieldErrors.rules}</p>
          ) : null}

          <p className="m-0 text-xs leading-5 text-[#85869a]">
            Every run messages whoever matches at that moment, so new customers join and people who
            no longer match drop out on their own. Customers who opted out of marketing SMS are
            never messaged.
          </p>
        </Card>
      </div>
    </form>
  );
}

const inputClass =
  "h-12 w-full rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-sm font-normal text-[#292a34] outline-none placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10";

function Card({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="overflow-hidden rounded-xl border border-[#ececf5] bg-white shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
      <header className="border-b border-[#ececf5] px-5 py-5">
        <h2 className="m-0 text-base font-semibold">{title}</h2>
      </header>
      <div className="grid gap-5 p-5">{children}</div>
    </section>
  );
}

function Field({
  children,
  errors,
  hint,
  label,
  name
}: {
  children: ReactNode;
  errors: Record<string, string> | undefined;
  hint?: string;
  label: string;
  name: string;
}) {
  const error = errors?.[name];

  return (
    <label className="grid gap-2 text-sm font-medium text-[#292a34]">
      {label}
      {children}
      {error ? (
        <span className="text-xs font-normal text-[#b3273f]">{error}</span>
      ) : hint ? (
        <span className="text-xs font-normal text-[#85869a]">{hint}</span>
      ) : null}
    </label>
  );
}
