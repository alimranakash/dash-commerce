import { DashboardShell } from "../../../components/dashboard/dashboard-shell";

/** What a team member sees instead of the automation form: the pages are an owner's or an admin's. */
export function AutomationManagerNotice({ storeSlug }: { storeSlug: string }) {
  return (
    <DashboardShell storeSlug={storeSlug}>
      <section className="resource-page">
        <div className="catalog-page-heading">
          <h1>SMS Automations</h1>
        </div>
        <p className="m-0 rounded-lg border border-[#ececf5] bg-white px-5 py-4 text-sm text-[#555762]">
          Only the store owner or an admin can create or change SMS automations, because they spend
          the store&apos;s SMS allowance on their own.
        </p>
      </section>
    </DashboardShell>
  );
}
