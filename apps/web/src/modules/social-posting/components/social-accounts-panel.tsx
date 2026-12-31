"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { DeleteConfirmationButton } from "../../../components/dashboard/delete-confirmation-button";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import {
  connectTelegramAction,
  disconnectSocialAccountAction,
  setSocialAccountAutoPostAction,
  type SocialActionState
} from "../social-accounts.actions";
import type { SocialAccountView } from "../social-accounts.service";
import type { SocialAppOwner } from "../social-apps.service";
import {
  SOCIAL_PLATFORM_DEFINITIONS,
  SOCIAL_PLATFORMS,
  type SocialOAuthProvider,
  type SocialPlatform
} from "../social-platforms";
import { SocialPlatformBadge } from "./social-platform-badge";

type SocialAccountsPanelProps = {
  accounts: SocialAccountView[];
  /** Whose app each sign-in would go through. Missing: nobody has made one yet. */
  appOwners: Partial<Record<SocialOAuthProvider, SocialAppOwner>>;
  canManage: boolean;
  /** False on a server with no encryption key, where nothing can be connected. */
  canStoreKeys: boolean;
};

export function SocialAccountsPanel({
  accounts,
  appOwners,
  canManage,
  canStoreKeys
}: SocialAccountsPanelProps) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {SOCIAL_PLATFORMS.map((platform) => (
        <PlatformCard
          accounts={accounts.filter((account) => account.platform === platform)}
          appOwners={appOwners}
          canManage={canManage}
          canStoreKeys={canStoreKeys}
          key={platform}
          platform={platform}
        />
      ))}
    </div>
  );
}

const connectClass =
  "inline-flex h-9 shrink-0 items-center rounded-lg border border-[#7c3aed] bg-white px-3.5 text-xs font-semibold text-[#6d3cf5] transition hover:bg-[#f7f3ff]";

function PlatformCard({
  accounts,
  appOwners,
  canManage,
  canStoreKeys,
  platform
}: Omit<SocialAccountsPanelProps, "accounts"> & {
  accounts: SocialAccountView[];
  platform: SocialPlatform;
}) {
  const definition = SOCIAL_PLATFORM_DEFINITIONS[platform];
  const { provider } = definition;
  const appOwner = provider ? appOwners[provider] : undefined;
  const [formOpen, setFormOpen] = useState(false);
  const connectLabel = accounts.some((account) => account.needsReconnect)
    ? "Reconnect"
    : accounts.length > 0
      ? "Add or change"
      : "Connect";

  return (
    <section className="grid content-start gap-4 rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
      <div className="flex items-start gap-3">
        <SocialPlatformBadge platform={platform} />
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-sm font-semibold text-[#20212a]">{definition.label}</h3>
          <p className="m-0 mt-1 text-xs leading-5 text-[#85869a]">{definition.note}</p>
        </div>
        {!canStoreKeys ? (
          <span className="shrink-0 rounded-full bg-[#f0f0f3] px-2.5 py-1 text-[11px] font-semibold text-[#555762]">
            Not available yet
          </span>
        ) : !canManage ? null : provider && !appOwner ? (
          <Link
            className={connectClass}
            href={`/dashboard/settings/social-posting/setup/${provider}`}
          >
            Set up
          </Link>
        ) : provider ? (
          <div className="grid shrink-0 justify-items-end gap-2">
            {/* A plain link: Next would prefetch a Link, starting a sign-in by itself. */}
            <a
              className={connectClass}
              href={`/api/social/connect/${provider}?platform=${platform}`}
            >
              {connectLabel}
            </a>
            {appOwner === "store" ? (
              <Link
                className="text-xs font-medium text-[#85869a] underline-offset-2 hover:underline"
                href={`/dashboard/settings/social-posting/setup/${provider}`}
              >
                App keys
              </Link>
            ) : null}
          </div>
        ) : (
          <button
            aria-expanded={formOpen}
            className={connectClass}
            onClick={() => setFormOpen((open) => !open)}
            type="button"
          >
            {formOpen ? "Close" : connectLabel}
          </button>
        )}
      </div>

      {accounts.map((account) => (
        <AccountRow account={account} canManage={canManage} key={account.id} />
      ))}

      {platform === "TELEGRAM" && formOpen ? <TelegramForm /> : null}
    </section>
  );
}

function AccountRow({ account, canManage }: { account: SocialAccountView; canManage: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { openUpgrade } = useUpgradePrompt();

  function toggle(autoPost: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await setSocialAccountAutoPostAction(account.id, autoPost);

      if (result.lockedFeature) {
        openUpgrade(result.lockedFeature);
      } else if (result.status === "error") {
        setError(result.message ?? "That did not work.");
      }
    });
  }

  return (
    <div className="grid gap-1.5 rounded-lg border border-[#ececf5] bg-[#fafaff] px-3.5 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 truncate text-sm font-medium text-[#30313d]">{account.name}</p>
          {account.username ? (
            <p className="m-0 truncate text-xs text-[#85869a]">@{account.username}</p>
          ) : null}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#555762]">
          <input
            checked={account.autoPost}
            className="h-4 w-4 accent-[#7c3aed]"
            disabled={!canManage || pending}
            onChange={(event) => toggle(event.target.checked)}
            type="checkbox"
          />
          Auto-post
        </label>
        {canManage ? (
          <DeleteConfirmationButton
            action={async () => {
              await disconnectSocialAccountAction(account.id);
            }}
            ariaLabel={`Disconnect ${account.name}`}
            className="grid h-8 w-8 place-items-center rounded-md text-[#85869a] hover:bg-white hover:text-[#b3273f]"
            confirm={{
              confirmLabel: "Disconnect",
              description: `Nothing more will be posted to ${account.name}. What is already there stays.`,
              pendingLabel: "Disconnecting…",
              title: `Disconnect ${account.name}?`
            }}
            title="Disconnect"
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
          </DeleteConfirmationButton>
        ) : null}
      </div>
      {account.needsReconnect ? (
        <p className="m-0 text-xs leading-5 text-amber-800">
          {account.statusNote ?? "Reconnect this account to carry on posting."}
        </p>
      ) : null}
      {error ? <p className="m-0 text-xs text-rose-700">{error}</p> : null}
    </div>
  );
}

const initialState: SocialActionState = { status: "idle" };
const inputClass =
  "h-11 w-full rounded-lg border border-[#e5e3f1] bg-white px-3.5 text-sm font-normal text-[#292a34] outline-none placeholder:text-[#a2a3b0] focus:border-[#8b5cf6] focus:ring-2 focus:ring-[#7c3aed]/10";

function TelegramForm() {
  const [state, formAction, isPending] = useActionState(connectTelegramAction, initialState);
  const { openUpgrade } = useUpgradePrompt();

  useEffect(() => {
    openUpgrade(state.lockedFeature);
  }, [openUpgrade, state]);

  return (
    <form action={formAction} className="grid gap-3 border-t border-[#ececf5] pt-4">
      <ol className="m-0 grid gap-1 pl-4 text-xs leading-5 text-[#777985]">
        <li>
          In Telegram, open <strong>@BotFather</strong>, send <code>/newbot</code>, and copy the
          token it gives you.
        </li>
        <li>Add that bot to your channel as an admin, with “Post messages” allowed.</li>
        <li>Paste the token and your channel&apos;s @username here.</li>
      </ol>
      <label className="grid gap-1.5 text-xs font-medium text-[#292a34]">
        Bot token
        <input
          autoComplete="off"
          className={inputClass}
          name="botToken"
          placeholder="123456789:AA…"
          required
          type="password"
        />
        <FieldError message={state.fieldErrors?.botToken} />
      </label>
      <label className="grid gap-1.5 text-xs font-medium text-[#292a34]">
        Channel or group
        <input className={inputClass} name="chat" placeholder="@myshop" required type="text" />
        <FieldError message={state.fieldErrors?.chat} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={connectClass} disabled={isPending} type="submit">
          {isPending ? "Checking…" : "Connect channel"}
        </button>
        {state.message && !state.lockedFeature ? (
          <p
            aria-live="polite"
            className={`m-0 text-xs ${state.status === "error" ? "text-[#b3273f]" : "text-[#119c73]"}`}
          >
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}

function FieldError({ message }: { message: string | undefined }) {
  return message ? <span className="text-xs font-normal text-[#b3273f]">{message}</span> : null;
}
