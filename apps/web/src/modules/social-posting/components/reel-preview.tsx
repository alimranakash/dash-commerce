"use client";

import { Clapperboard, Download, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { PlanFeatureKey } from "../../billing/plan-features";
import type { ReelPreview as ReelAnswer } from "../social-reels.service";

const ASK_EVERY_MS = 3000;
/** A busy server makes one reel after another, so this is longer than one takes. */
const GIVE_UP_MS = 5 * 60_000;

type State = ReelAnswer | { status: "idle" };

/** Makes the product's reel, then shows it. The same file is what gets posted. */
export function ReelPreview({ disabled, productId }: { disabled: boolean; productId: string }) {
  const [state, setState] = useState<State>({ status: "idle" });
  const open = useRef(true);
  const { openUpgrade } = useUpgradePrompt();

  useEffect(() => {
    open.current = true;

    return () => {
      open.current = false;
    };
  }, []);

  async function make() {
    const started = Date.now();

    setState({ status: "working" });

    while (open.current) {
      const answer = await ask(productId);

      if (!open.current) {
        return;
      }

      if (answer.lockedFeature) {
        openUpgrade(answer.lockedFeature);
        setState({ status: "idle" });
        return;
      }

      if (answer.status !== "working") {
        setState(answer);
        return;
      }

      if (Date.now() - started > GIVE_UP_MS) {
        setState({
          message: "This is taking longer than usual. Try again in a few minutes.",
          status: "failed"
        });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, ASK_EVERY_MS));
    }
  }

  return (
    <div className="grid justify-items-start gap-3">
      {state.status === "ready" ? (
        <>
          <video
            className="aspect-[9/16] w-full max-w-[240px] rounded-lg bg-black"
            controls
            playsInline
            src={state.url}
          />
          <a
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#e5e3f1] bg-white px-4 text-sm font-medium text-[#555762] hover:bg-[#f7f7fb]"
            download={`reel-${productId}.mp4`}
            href={state.url}
          >
            <Download aria-hidden="true" className="h-4 w-4" /> Download reel
          </a>
          <p className="m-0 text-xs leading-5 text-[#85869a]">
            For a trending song, download the reel and add the song in the Facebook or Instagram
            app.
          </p>
        </>
      ) : (
        <button
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#e5e3f1] bg-white px-4 text-sm font-medium text-[#555762] hover:bg-[#f7f7fb] disabled:cursor-not-allowed disabled:opacity-60"
          disabled={disabled || state.status === "working"}
          onClick={() => void make()}
          type="button"
        >
          {state.status === "working" ? (
            <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          ) : (
            <Clapperboard aria-hidden="true" className="h-4 w-4" />
          )}
          {state.status === "working" ? "Making the reel…" : "Preview reel"}
        </button>
      )}
      <p aria-live="polite" className="m-0 text-sm text-[#b3273f] empty:hidden">
        {state.status === "failed" ? state.message : ""}
      </p>
    </div>
  );
}

async function ask(
  productId: string
): Promise<ReelAnswer & { lockedFeature?: PlanFeatureKey | undefined }> {
  try {
    const response = await fetch("/api/social/reel", {
      body: JSON.stringify({ productId }),
      headers: { "Content-Type": "application/json" },
      method: "POST"
    });

    return await response.json();
  } catch {
    return { message: "Could not reach the server. Please try again.", status: "failed" };
  }
}
