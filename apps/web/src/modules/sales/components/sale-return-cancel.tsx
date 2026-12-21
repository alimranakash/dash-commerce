"use client";

import { Undo2 } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { SaleReturnActionState } from "../sale-return.actions";

const initialState: SaleReturnActionState = { status: "idle" };

/**
 * Cancelling asks once more, in words that say what it does — the shared
 * delete dialog would call it deleting, and a cancelled return is kept.
 */
export function SaleReturnCancel({
  action,
  consequences
}: {
  action: (state: SaleReturnActionState, formData: FormData) => Promise<SaleReturnActionState>;
  /** What cancelling will undo, one sentence each. */
  consequences: string[];
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const [confirming, setConfirming] = useState(false);
  const { openUpgrade } = useUpgradePrompt();

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  if (!confirming) {
    return (
      <div className="grid gap-3">
        {state.status === "error" && state.message && !state.lockedFeature ? (
          <p className="form-error">{state.message}</p>
        ) : null}
        <button
          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 text-xs font-semibold text-rose-700"
          onClick={() => setConfirming(true)}
          type="button"
        >
          <Undo2 className="h-3.5 w-3.5" /> Cancel this return
        </button>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className="grid gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4"
    >
      <p className="m-0 text-sm font-semibold text-rose-800">Cancel this return?</p>
      {consequences.length ? (
        <ul className="m-0 grid gap-1 pl-4 text-xs leading-5 text-rose-800">
          {consequences.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-xs leading-5 text-rose-800">
          It moved no stock and no money, so nothing else changes.
        </p>
      )}
      <p className="m-0 text-[11px] leading-5 text-rose-700">
        The return stays on record, marked cancelled.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white disabled:opacity-60"
          disabled={isPending}
          type="submit"
        >
          {isPending ? "Cancelling..." : "Yes, cancel the return"}
        </button>
        <button
          className="inline-flex h-9 items-center rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700"
          disabled={isPending}
          onClick={() => setConfirming(false)}
          type="button"
        >
          Keep it
        </button>
      </div>
    </form>
  );
}
