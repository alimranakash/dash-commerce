import { AdminPageHeader } from "../../../components/admin/admin-ui";
import { isSecretEncryptionConfigured } from "../../../lib/secret-box";
import { AdminSocialApps } from "../../../modules/admin/components/admin-social-apps";
import { listSocialAppViews } from "../../../modules/social-posting/social-apps.service";

export default async function AdminSocialPage() {
  const apps = await listSocialAppViews();

  return (
    <section className="mx-auto grid w-full max-w-[1080px] gap-5">
      <AdminPageHeader
        description="Optional. Sellers can add keys of their own in Settings > Social Auto-Post. Add a platform here instead and every seller without their own keys just presses Connect."
        title="Social Apps"
      />
      <AdminSocialApps apps={apps} canStoreSecrets={isSecretEncryptionConfigured()} />
    </section>
  );
}
