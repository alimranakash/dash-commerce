"use client";

import { Loader2, Share2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { SocialAccountView } from "../social-accounts.service";
import { shareProductAction, type SocialPostActionResult } from "../social-posts.actions";
import type { SocialPostView } from "../social-posts.service";
import { SOCIAL_PLATFORM_DEFINITIONS } from "../social-platforms";
import { SocialPostsList } from "./social-posts-list";

/** Shares a product that already exists, and shows where it has been. */
export function ProductShareCard({
  accounts,
  live,
  posts,
  productId
}: {
  accounts: SocialAccountView[];
  live: boolean;
  posts: SocialPostView[];
  productId: string;
}) {
  const usable = accounts.filter((account) => !account.needsReconnect);
  const [chosen, setChosen] = useState(() => usable.map((account) => account.id));
  const [caption, setCaption] = useState("");
  const [result, setResult] = useState<SocialPostActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const { openUpgrade } = useUpgradePrompt();

  function share() {
    setResult(null);
    startTransition(async () => {
      const answer = await shareProductAction({
        accountIds: chosen,
        ...(caption.trim() ? { caption } : {}),
        productId
      });

      if (answer.lockedFeature) {
        openUpgrade(answer.lockedFeature);
      } else {
        setResult(answer);
      }
    });
  }

  return (
    <section className="rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
      <h2 className="m-0 text-base font-semibold text-[#20212a]">Share on social media</h2>

      {accounts.length === 0 ? (
        <p className="m-0 mt-2 text-sm leading-6 text-[#777985]">
          No social account is connected yet.{" "}
          <Link
            className="font-medium text-[#6d3cf5] hover:underline"
            href="/dashboard/settings/social-posting"
          >
            Connect Facebook, Instagram, TikTok and more
          </Link>
          .
        </p>
      ) : (
        <div className="mt-4 grid gap-4">
          <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">Accounts to post to</legend>
            {accounts.map((account) => (
              <label
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${chosen.includes(account.id) ? "border-[#7c3aed] bg-[#f7f3ff] text-[#5b31db]" : "border-[#e5e3f1] bg-white text-[#30313d]"} ${account.needsReconnect ? "opacity-60" : "cursor-pointer"}`}
                key={account.id}
              >
                <input
                  checked={chosen.includes(account.id)}
                  className="accent-[#7c3aed]"
                  disabled={account.needsReconnect}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, account.id]
                        : current.filter((id) => id !== account.id)
                    )
                  }
                  type="checkbox"
                />
                {account.name}
                <span className="text-xs text-[#85869a]">
                  {SOCIAL_PLATFORM_DEFINITIONS[account.platform].label}
                  {account.needsReconnect ? " · reconnect it first" : ""}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1.5 text-sm font-medium text-[#292a34]">
            Caption for this post (optional)
            <textarea
              className="h-24 w-full resize-y rounded-lg border border-[#e5e3f1] bg-white px-3.5 py-3 text-sm font-normal text-[#292a34] outline-none placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10"
              onChange={(event) => setCaption(event.target.value)}
              placeholder="Leave empty to use the product's saved caption."
              value={caption}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#7548f5] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#6436e8] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={pending || !live || chosen.length === 0}
              onClick={share}
              type="button"
            >
              {pending ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Share2 aria-hidden="true" className="h-4 w-4" />
              )}
              Share now
            </button>
            <p
              aria-live="polite"
              className={`m-0 text-sm ${result && !result.ok ? "text-[#b3273f]" : "text-[#777985]"}`}
            >
              {result?.message ??
                (live ? "" : "Set the product to Active and Public and save it first.")}
            </p>
          </div>
        </div>
      )}

      {posts.length > 0 ? (
        <div className="mt-4 border-t border-[#ececf5] pt-1">
          <SocialPostsList posts={posts} showProduct={false} />
        </div>
      ) : null}
    </section>
  );
}
