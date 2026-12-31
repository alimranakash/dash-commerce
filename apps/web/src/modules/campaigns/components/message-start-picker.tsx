"use client";

import Link from "next/link";
import {
  findReadyMessage,
  isOwnMessage,
  needsCoupon,
  READY_MESSAGES
} from "../campaign-ready-messages";
import type { CampaignTemplateOption } from "./campaign-form";
import type { useMessageLanguage } from "./message-language";

/**
 * Fills the message box from a ready message, in the form's current language,
 * or from one of the shop's own templates.
 *
 * The text is copied, not linked: editing a template later must not rewrite a
 * campaign already written from it, least of all one that has gone out. The
 * list goes back to its label after each pick, so the same one can be picked
 * again.
 */
export function MessageStartPicker({
  body,
  language,
  templates = []
}: {
  body: string;
  language: ReturnType<typeof useMessageLanguage>;
  templates?: CampaignTemplateOption[];
}) {
  function pick(value: string) {
    const [kind, id = ""] = value.split(":");
    const next =
      kind === "ready"
        ? findReadyMessage(id)?.text[language.current]
        : templates.find((template) => template.id === id)?.body;

    if (!next) {
      return;
    }

    const wouldLose =
      language.hasHiddenOwnMessage() ||
      (isOwnMessage(body) && !templates.some((template) => template.body === body));

    if (wouldLose && !window.confirm("Replace the message you have written with this one?")) {
      return;
    }

    language.startFrom(next);
  }

  return (
    <label className="grid gap-2 text-sm font-medium text-[#292a34]">
      Start from a ready message
      <select
        className="h-12 w-full rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-sm font-normal text-[#292a34] outline-none focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10"
        onChange={(event) => pick(event.target.value)}
        value=""
      >
        <option value="">Choose a message…</option>
        {templates.length > 0 ? (
          <optgroup label="Your templates">
            {templates.map((template) => (
              <option key={template.id} value={`saved:${template.id}`}>
                {template.name}
              </option>
            ))}
          </optgroup>
        ) : null}
        <optgroup label="Ready messages">
          {READY_MESSAGES.map((message) => (
            <option key={message.id} value={`ready:${message.id}`}>
              {message.label}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}

/** Said under the message box of a form that can attach a coupon. */
export function CouponCodeNote({ body }: { body: string }) {
  if (!needsCoupon(body)) {
    return null;
  }

  return (
    <p className="m-0 text-xs leading-5 text-[#85869a]">
      Attach a coupon below: its code replaces{" "}
      <code className="font-mono text-[#6d3cf5]">{"{{coupon_code}}"}</code>, and without one the
      message cannot be sent. No coupon yet?{" "}
      <Link className="font-medium text-[#6d3cf5] hover:underline" href="/dashboard/coupons">
        Create one
      </Link>{" "}
      first.
    </p>
  );
}
