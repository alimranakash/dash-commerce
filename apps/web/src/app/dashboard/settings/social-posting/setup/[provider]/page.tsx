import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardShell } from "../../../../../../components/dashboard/dashboard-shell";
import { isSecretEncryptionConfigured } from "../../../../../../lib/secret-box";
import { FeatureGate } from "../../../../../../modules/billing/components/feature-gate";
import { SocialAppSetup } from "../../../../../../modules/social-posting/components/social-app-setup";
import { SOCIAL_APP_GUIDES } from "../../../../../../modules/social-posting/social-app-guides";
import { getStoreSocialAppView } from "../../../../../../modules/social-posting/social-apps.service";
import { socialAppOrigin } from "../../../../../../modules/social-posting/social-oauth-state";
import {
  isSocialOAuthProvider,
  platformsOfProvider,
  SOCIAL_PLATFORM_DEFINITIONS
} from "../../../../../../modules/social-posting/social-platforms";
import { socialPhotoPrefix } from "../../../../../../modules/social-posting/social-verification-file";
import { getStoreAccess } from "../../../../../../modules/stores/queries";

type SetupPageProps = { params: Promise<{ provider: string }> };

/** Where a seller makes their own app for a platform and enters its keys. */
export default async function SocialAppSetupPage({ params }: SetupPageProps) {
  const { canManage, store } = await getStoreAccess();
  const { provider } = await params;

  if (!isSocialOAuthProvider(provider)) {
    notFound();
  }

  const app = await getStoreSocialAppView(store.id, provider);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <div>
          <Link
            className="text-sm font-medium text-[#6d3cf5]"
            href="/dashboard/settings/social-posting"
          >
            ← Social Auto-Post
          </Link>
          <div className="catalog-page-heading mt-3">
            <h1>Set up {SOCIAL_APP_GUIDES[provider].label}</h1>
            <FeatureGate feature="social_auto_post" storeId={store.id} />
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#737582]">
            You do this once. Make your own app on the platform by following the steps, then enter
            its two keys at the bottom.
          </p>
        </div>
        {isSecretEncryptionConfigured() ? (
          <SocialAppSetup
            app={app}
            canManage={canManage}
            connectLinks={platformsOfProvider(provider).map((platform) => ({
              href: `/api/social/connect/${provider}?platform=${platform}`,
              label: `Connect ${SOCIAL_PLATFORM_DEFINITIONS[platform].label}`
            }))}
            copyValues={{
              domain: new URL(socialAppOrigin()).hostname,
              photoFolder: socialPhotoPrefix(store.id),
              privacy: `${socialAppOrigin()}/social-app/${store.slug}`,
              redirect: app.redirectUri,
              scopes: app.scopes.join(", ")
            }}
          />
        ) : (
          <p className="form-error">
            Keys cannot be saved on this server yet. Please contact StoreIM support.
          </p>
        )}
      </section>
    </DashboardShell>
  );
}
