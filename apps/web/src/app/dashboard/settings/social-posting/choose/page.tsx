import { redirect } from "next/navigation";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { SocialChooseForm } from "../../../../../modules/social-posting/components/social-choose-form";
import { connectChosenAccountsAction } from "../../../../../modules/social-posting/social-accounts.actions";
import { listConnectOptions } from "../../../../../modules/social-posting/social-accounts.service";
import { getStoreAccess } from "../../../../../modules/stores/queries";

type ChoosePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Between the platform's sign-in and the settings page: which pages to use. */
export default async function ChooseSocialAccountsPage({ searchParams }: ChoosePageProps) {
  const { canManage, store, userId } = await getStoreAccess();
  const { session } = await searchParams;
  const options =
    canManage && userId && typeof session === "string"
      ? await listConnectOptions({ id: session, storeId: store.id, userId })
      : null;

  if (!options || typeof session !== "string") {
    redirect("/dashboard/settings/social-posting?error=state");
  }

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page">
        <div>
          <div className="catalog-page-heading">
            <h1>Choose where to post</h1>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#737582]">
            Tick the ones that belong to {store.name}. You can change this at any time.
          </p>
        </div>
        <SocialChooseForm
          action={connectChosenAccountsAction.bind(null, session)}
          options={options}
        />
      </section>
    </DashboardShell>
  );
}
