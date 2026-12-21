"use client";

import { Button } from "@dash/ui";
import { useActionState, useEffect } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import type { SaleActionState } from "../sale.actions";

const initialState: SaleActionState = { status: "idle" };

/**
 * Takes a payment on a sale its returns have locked: the amount comes off
 * what is owed and is added to what was paid, and nothing else on the sale
 * changes.
 */
export function SalePaymentForm({
  action,
  due,
  dueLabel
}: {
  action: (state: SaleActionState, formData: FormData) => Promise<SaleActionState>;
  /** What is owed, as a plain amount — the most this can take. */
  due: string;
  dueLabel: string;
}) {
  const [state, formAction, isPending] = useActionState(action, initialState);
  const { openUpgrade } = useUpgradePrompt();

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  return (
    <form action={formAction} className="grid gap-3">
      <p className="m-0 text-xs leading-5 text-[#777985]">
        {dueLabel} is still owed. A payment taken here is added to what was paid, by the sale&apos;s
        own payment method.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid flex-1 gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#777985]">
          Amount received
          <input
            className="h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm font-normal normal-case tracking-normal text-[#20212a] outline-none focus:border-[#8b5cf6]"
            defaultValue={due}
            max={due}
            min={0.01}
            name="amount"
            required
            step="0.01"
            type="number"
          />
        </label>
        <Button className="primary action-button" disabled={isPending} type="submit">
          {isPending ? "Saving..." : "Record payment"}
        </Button>
      </div>
      {state.status === "error" && state.message && !state.lockedFeature ? (
        <p className="form-error">{state.message}</p>
      ) : null}
    </form>
  );
}
