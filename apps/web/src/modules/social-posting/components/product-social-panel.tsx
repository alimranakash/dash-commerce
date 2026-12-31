"use client";

import Link from "next/link";
import type { SocialAccountView } from "../social-accounts.service";
import { SOCIAL_PLATFORM_DEFINITIONS } from "../social-platforms";

/**
 * Where this one product goes, ticked as the settings say and changeable here.
 * `socialPostShown` tells "nothing ticked" apart from a form without the panel.
 */
export function ProductSocialPanel({ accounts }: { accounts: SocialAccountView[] }) {
  return (
    <>
      <input name="socialPostShown" type="hidden" value="1" />
      {accounts.map((account) => (
        <label className="field-check" key={account.id}>
          <input
            defaultChecked={account.autoPost}
            name="socialAccountIds"
            role="switch"
            type="checkbox"
            value={account.id}
          />
          <span className="field-check-title">{account.name}</span>
          <small>
            {SOCIAL_PLATFORM_DEFINITIONS[account.platform].label}
            {account.needsReconnect ? " · waits until it is reconnected" : ""}
            {account.platform === "TIKTOK" ? " · arrives as a draft in your TikTok inbox" : ""}
          </small>
        </label>
      ))}
      <p className="product-editor-hint">
        Uses the Social Caption above, or your{" "}
        <Link href="/dashboard/settings/social-posting">usual caption</Link> when it is empty.
      </p>
    </>
  );
}
