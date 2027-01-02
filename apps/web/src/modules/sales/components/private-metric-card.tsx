"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

type PrivateMetricCardProps = {
  label: string;
  /** Already formatted, e.g. "BDT 1,250.00". */
  value: string;
};

/**
 * A figure kept covered until it is clicked, so a customer at the counter
 * cannot read the shop's turnover off the screen. Covered, the amount is not
 * drawn at all, and the dots are always the same number, so not even its size
 * shows. It is covered again on every visit. This hides the figure from
 * onlookers, not from the signed-in team member, who may click to read it.
 */
export function PrivateMetricCard({ label, value }: PrivateMetricCardProps) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;

  return (
    <button
      aria-label={shown ? `${label}: ${value}. Hide amount` : `${label}: hidden. Show amount`}
      className="w-full cursor-pointer rounded-xl border border-[#ececf5] bg-white p-5 text-left shadow-[0_8px_24px_rgba(62,54,114,0.04)] outline-none transition hover:border-[#ddd6fe] focus-visible:border-[#8b5cf6] focus-visible:ring-2 focus-visible:ring-[#7c3aed]/10"
      onClick={() => setShown((current) => !current)}
      title={shown ? "Click to hide" : "Click to show"}
      type="button"
    >
      <span className="flex items-center justify-between gap-2 text-xs font-semibold text-[#777985]">
        {label}
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      </span>
      <strong className="mt-2 block text-xl text-[#20212a]">{shown ? value : "••••••"}</strong>
    </button>
  );
}
