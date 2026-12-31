import { DashboardShell } from "../../../../components/dashboard/dashboard-shell";
import { isSecretEncryptionConfigured } from "../../../../lib/secret-box";
import { FeatureGate } from "../../../../modules/billing/components/feature-gate";
import { LockedFeaturePrompt } from "../../../../modules/billing/components/locked-feature-prompt";
import { isPlanFeatureKey } from "../../../../modules/billing/plan-features";
import { receiptTimeZone } from "../../../../modules/sales/sale-receipt";
import { SocialAccountsPanel } from "../../../../modules/social-posting/components/social-accounts-panel";
import { SocialPostingSettingsForm } from "../../../../modules/social-posting/components/social-posting-settings-form";
import { SocialPostsList } from "../../../../modules/social-posting/components/social-posts-list";
import {
  getSocialPostingSettings,
  listSocialAccounts
} from "../../../../modules/social-posting/social-accounts.service";
import { listAppOwners } from "../../../../modules/social-posting/social-apps.service";
import type { CaptionProduct } from "../../../../modules/social-posting/social-caption";
import {
  getCaptionPreviewProduct,
  listSocialPosts
} from "../../../../modules/social-posting/social-posts.service";
import { getStoreAccess } from "../../../../modules/stores/queries";

type SocialPostingPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Written here and only named in the address, which anyone can write. */
const CONNECT_ERRORS: Record<string, string> = {
  config: "Add that platform's keys first.",
  denied: "Nothing was connected, because the sign-in was cancelled.",
  exchange:
    "The platform did not complete the sign-in. If you entered your own app keys, check the secret, then try again.",
  manager: "Only the store owner or an admin can connect accounts.",
  noboards: "That Pinterest account has no public boards. Create one, then connect again.",
  noinstagram:
    "None of the Pages you allowed has an Instagram Business or Creator account linked to it. Link one in the Page's settings, then connect again.",
  nopages:
    "That Facebook account manages no Pages, or none were allowed. Connect again and tick every Page you want to use.",
  state: "That sign-in took too long or was started elsewhere. Please connect again."
};

export default async function SocialPostingPage({ searchParams }: SocialPostingPageProps) {
  const { canManage, store } = await getStoreAccess();
  const params = await searchParams;
  const [accounts, settings, posts, appOwners] = await Promise.all([
    listSocialAccounts(store.id),
    getSocialPostingSettings(store.id),
    listSocialPosts(store.id),
    listAppOwners(store.id)
  ]);
  const preview =
    (await getCaptionPreviewProduct(store, settings.hashtags)) ?? sampleProduct(store.name);
  const error = CONNECT_ERRORS[valueOf(params.error)];
  const locked = valueOf(params.locked);
  const connected = Number(valueOf(params.connected));

  return (
    <DashboardShell storeSlug={store.slug}>
      <LockedFeaturePrompt feature={isPlanFeatureKey(locked) ? locked : null} />
      <section className="resource-page max-w-none">
        <div>
          <div className="catalog-page-heading">
            <h1>Social Auto-Post</h1>
            <FeatureGate feature="social_auto_post" storeId={store.id} />
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#737582]">
            Create a product once and it is posted to your social accounts by itself, with its
            photos, price and link.
          </p>
        </div>

        {error ? <p className="form-error">{error}</p> : null}
        {connected > 0 ? (
          <p className="success-message">
            {connected === 1 ? "Account connected." : `${connected} accounts connected.`}
            {settings.enabled ? "" : " Now switch on posting below."}
          </p>
        ) : null}
        {!canManage ? (
          <p className="m-0 rounded-lg border border-[#ececf5] bg-white px-5 py-4 text-sm text-[#555762]">
            Only the store owner or an admin can change these settings.
          </p>
        ) : null}

        <h2 className="m-0 text-base font-semibold text-[#20212a]">1. Connect your accounts</h2>
        <SocialAccountsPanel
          accounts={accounts}
          appOwners={appOwners}
          canManage={canManage}
          canStoreKeys={isSecretEncryptionConfigured()}
        />

        <h2 className="m-0 text-base font-semibold text-[#20212a]">2. Choose what is posted</h2>
        <SocialPostingSettingsForm canManage={canManage} preview={preview} settings={settings} />

        <h2 className="m-0 text-base font-semibold text-[#20212a]">Recent posts</h2>
        <section className="rounded-xl border border-[#ececf5] bg-white px-5 py-2 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
          {posts.length > 0 ? (
            <SocialPostsList posts={posts} showProduct timeZone={receiptTimeZone(store.timezone)} />
          ) : (
            <p className="m-0 py-6 text-center text-sm text-[#85869a]">
              Nothing posted yet. Your next product will show up here.
            </p>
          )}
        </section>
      </section>
    </DashboardShell>
  );
}

function valueOf(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Shown until the shop has a product of its own to preview with. */
function sampleProduct(store: string): CaptionProduct {
  return {
    description: "Soft cotton, made for hot days. Available in three colours.",
    hashtags: "",
    link: "https://example.com/products/cotton-panjabi",
    oldPrice: "৳1,500",
    price: "৳1,250",
    store,
    title: "Cotton Panjabi"
  };
}
