"use client";

import { ExternalLink, Loader2, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import {
  cancelSocialPostAction,
  retrySocialPostAction,
  type SocialPostActionResult
} from "../social-posts.actions";
import type { SocialPostView } from "../social-posts.service";
import { SOCIAL_PLATFORM_DEFINITIONS } from "../social-platforms";
import { SocialPlatformBadge } from "./social-platform-badge";

/** What was posted where, with a way to retry or stop each one. */
export function SocialPostsList({
  posts,
  showProduct,
  timeZone
}: {
  posts: SocialPostView[];
  showProduct: boolean;
  timeZone?: string | undefined;
}) {
  return (
    <ul className="m-0 grid list-none gap-0 p-0">
      {posts.map((post) => (
        <PostRow key={post.id} post={post} showProduct={showProduct} timeZone={timeZone} />
      ))}
    </ul>
  );
}

function PostRow({
  post,
  showProduct,
  timeZone
}: {
  post: SocialPostView;
  showProduct: boolean;
  timeZone: string | undefined;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { openUpgrade } = useUpgradePrompt();
  const status = statusOf(post);
  const label = SOCIAL_PLATFORM_DEFINITIONS[post.platform].label;

  function run(action: (postId: string, productId: string) => Promise<SocialPostActionResult>) {
    setError(null);
    startTransition(async () => {
      const result = await action(post.id, post.productId);

      if (result.lockedFeature) {
        openUpgrade(result.lockedFeature);
      } else if (!result.ok) {
        setError(result.message);
      }
    });
  }

  return (
    <li className="flex items-start gap-3 border-b border-[#f4f4f9] py-3.5 last:border-b-0">
      <SocialPlatformBadge platform={post.platform} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#30313d]">
          {showProduct ? (
            <Link
              className="font-semibold text-[#6d3cf5] hover:underline"
              href={`/dashboard/products/${post.productId}/edit`}
            >
              {post.productTitle}
            </Link>
          ) : null}
          <span className={showProduct ? "text-xs text-[#85869a]" : "font-medium"}>
            {label}
            {post.format === "REEL" ? " reel" : ""} · {post.accountName}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.className}`}
          >
            {status.label}
          </span>
        </p>
        <p className="m-0 mt-1 text-xs leading-5 text-[#85869a]">
          <time dateTime={new Date(post.when).toISOString()} suppressHydrationWarning>
            {new Intl.DateTimeFormat("en-GB", {
              dateStyle: "medium",
              timeStyle: "short",
              ...(timeZone ? { timeZone } : {})
            }).format(new Date(post.when))}
          </time>
          {status.hint ? ` · ${status.hint}` : ""}
          {post.error ? ` · ${post.error}` : ""}
        </p>
        {error ? <p className="m-0 mt-1 text-xs text-rose-700">{error}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {pending ? (
          <Loader2 aria-label="Working" className="h-4 w-4 animate-spin text-[#85869a]" />
        ) : null}
        {post.permalink ? (
          <a
            className="inline-flex items-center gap-1 text-xs font-medium text-[#6d3cf5] hover:underline"
            href={post.permalink}
            rel="noreferrer"
            target="_blank"
          >
            View <ExternalLink aria-hidden="true" className="h-3 w-3" />
          </a>
        ) : null}
        {post.canRetry ? (
          <button
            className="inline-flex items-center gap-1 rounded-md border border-[#e5e3f1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#555762] hover:bg-[#f7f7fb] disabled:opacity-60"
            disabled={pending}
            onClick={() => run(retrySocialPostAction)}
            type="button"
          >
            <RotateCcw aria-hidden="true" className="h-3 w-3" /> Retry
          </button>
        ) : null}
        {post.canCancel ? (
          <button
            className="inline-flex items-center gap-1 rounded-md border border-[#e5e3f1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#555762] hover:bg-[#f7f7fb] disabled:opacity-60"
            disabled={pending}
            onClick={() => run(cancelSocialPostAction)}
            type="button"
          >
            <X aria-hidden="true" className="h-3 w-3" /> Cancel
          </button>
        ) : null}
      </div>
    </li>
  );
}

function statusOf(post: SocialPostView): { className: string; hint?: string; label: string } {
  switch (post.status) {
    case "PUBLISHED":
      return { className: "bg-[#e5f8f2] text-[#119c73]", label: "Posted" };
    case "DRAFTED":
      return {
        className: "bg-[#e5f8f2] text-[#119c73]",
        hint: "Open your TikTok inbox and tap Post to publish it",
        label: "In your TikTok inbox"
      };
    case "FAILED":
      return { className: "bg-[#fdf2f4] text-[#b3273f]", label: "Failed" };
    case "CANCELLED":
      return { className: "bg-[#f0f0f3] text-[#555762]", label: "Cancelled" };
    case "QUEUED":
      return post.waitingForProduct
        ? {
            className: "bg-amber-50 text-amber-800",
            hint: "Goes out once the product is Active and Public",
            label: "Waiting"
          }
        : { className: "bg-[#f3f0ff] text-[#5b31db]", label: "Queued" };
    default:
      return { className: "bg-[#f3f0ff] text-[#5b31db]", label: "Posting" };
  }
}
