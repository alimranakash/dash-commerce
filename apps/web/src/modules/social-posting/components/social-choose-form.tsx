"use client";

import Link from "next/link";
import { useActionState, useEffect } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { SocialActionState } from "../social-accounts.actions";
import type { ConnectOption } from "../social-accounts.service";
import { SOCIAL_PLATFORM_DEFINITIONS } from "../social-platforms";
import { SocialPlatformBadge } from "./social-platform-badge";

const initialState: SocialActionState = { status: "idle" };

/** Which of the pages, accounts or boards a sign-in returned the shop will post to. */
export function SocialChooseForm({
  action,
  options
}: {
  action: (state: SocialActionState, formData: FormData) => Promise<SocialActionState>;
  options: ConnectOption[];
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const { openUpgrade } = useUpgradePrompt();
  const single = options.length <= 2;

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  return (
    <form action={formAction} className="grid max-w-2xl gap-4">
      {state.status === "error" && !state.lockedFeature ? (
        <p
          aria-live="polite"
          className="m-0 rounded-lg border border-[#f5c9d0] bg-[#fdf2f4] px-4 py-3 text-sm text-[#b3273f]"
        >
          {state.message}
        </p>
      ) : null}
      <div className="grid gap-2">
        {options.map((option) => (
          <label
            className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#ececf5] bg-white px-4 py-3.5 hover:bg-[#fafaff] has-[:checked]:border-[#7c3aed]"
            key={option.key}
          >
            <input
              className="h-4 w-4 accent-[#7c3aed]"
              defaultChecked={single || option.connected}
              name="accounts"
              type="checkbox"
              value={option.key}
            />
            <SocialPlatformBadge platform={option.platform} />
            <span className="grid min-w-0">
              <span className="truncate text-sm font-semibold text-[#20212a]">{option.name}</span>
              <span className="text-xs text-[#85869a]">
                {SOCIAL_PLATFORM_DEFINITIONS[option.platform].label}{" "}
                {SOCIAL_PLATFORM_DEFINITIONS[option.platform].accountNoun}
                {option.username ? ` · @${option.username}` : ""}
                {option.connected ? " · already connected" : ""}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="h-11 rounded-lg bg-[#7548f5] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#6436e8] disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isPending}
          type="submit"
        >
          {isPending ? "Connecting…" : "Connect selected"}
        </button>
        <Link
          className="inline-flex h-11 items-center rounded-lg border border-[#e5e3f1] px-4 text-sm font-medium text-[#555762] transition hover:bg-[#f7f7fb]"
          href="/dashboard/settings/social-posting"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
