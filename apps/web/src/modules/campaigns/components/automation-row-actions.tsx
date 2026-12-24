"use client";

import { Edit3, Loader2, Power, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { DeleteConfirmationButton } from "../../../components/dashboard/delete-confirmation-button";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import { deleteAutomationAction, setAutomationEnabledAction } from "../automation.actions";

type AutomationRowActionsProps = {
  automationId: string;
  canManage: boolean;
  enabled: boolean;
  name: string;
};

/**
 * Switch on or off, edit, delete. Switching on can be refused by the plan,
 * which opens the upgrade dialog; switching off never is.
 */
export function AutomationRowActions({
  automationId,
  canManage,
  enabled,
  name
}: AutomationRowActionsProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { openUpgrade } = useUpgradePrompt();

  if (!canManage) {
    return (
      <Link
        className="text-xs font-medium text-[#6d3cf5] hover:underline"
        href={`/dashboard/marketing/automations/${automationId}`}
      >
        View
      </Link>
    );
  }

  function toggle() {
    setError(null);
    startTransition(async () => {
      const result = await setAutomationEnabledAction(automationId, !enabled);

      if (result.lockedFeature) {
        openUpgrade(result.lockedFeature);
      } else if (result.status === "error") {
        setError(result.message ?? "Could not change this automation.");
      }
    });
  }

  return (
    <div className="grid justify-items-end gap-1">
      <div className="catalog-row-actions">
        <button
          aria-label={enabled ? `Switch off ${name}` : `Switch on ${name}`}
          disabled={pending}
          onClick={toggle}
          title={enabled ? "Switch off" : "Switch on"}
          type="button"
        >
          {pending ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Power aria-hidden="true" />
          )}
        </button>
        <Link
          aria-label={`Edit ${name}`}
          href={`/dashboard/marketing/automations/${automationId}`}
          title="Edit"
        >
          <Edit3 aria-hidden="true" />
        </Link>
        <DeleteConfirmationButton
          action={deleteAutomationAction.bind(null, automationId)}
          ariaLabel={`Delete ${name}`}
          confirm={{
            confirmLabel: "Delete automation",
            description: `${name} will stop and be removed. The messages it already sent stay in Campaigns.`,
            pendingLabel: "Deleting...",
            title: `Delete ${name}?`
          }}
          title="Delete"
        >
          <Trash2 aria-hidden="true" />
        </DeleteConfirmationButton>
      </div>
      {error ? <span className="text-[11px] text-rose-700">{error}</span> : null}
    </div>
  );
}
