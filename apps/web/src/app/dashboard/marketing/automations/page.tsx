import { HandCoins, Plus, Repeat } from "lucide-react";
import Link from "next/link";
import { DashboardShell } from "../../../../components/dashboard/dashboard-shell";
import { FeatureGate } from "../../../../modules/billing/components/feature-gate";
import { describeAudienceRules } from "../../../../modules/campaigns/audience.schema";
import { AUTOMATION_FREQUENCY_LABELS } from "../../../../modules/campaigns/automation.schedule";
import { resolveAutomationRules } from "../../../../modules/campaigns/automation.schema";
import { listAutomationsForStore } from "../../../../modules/campaigns/automation.service";
import { getSchedulerHealth } from "../../../../modules/campaigns/campaign-delivery.service";
import { AutomationRowActions } from "../../../../modules/campaigns/components/automation-row-actions";
import { getStoreMessagingView } from "../../../../modules/notifications/store-messaging.service";
import { receiptTimeZone } from "../../../../modules/sales/sale-receipt";
import { getStoreAccess } from "../../../../modules/stores/queries";

type AutomationsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SmsAutomationsPage({ searchParams }: AutomationsPageProps) {
  const { canManage, store } = await getStoreAccess();
  const params = await searchParams;
  const timeZone = receiptTimeZone(store.timezone);
  const [automations, messaging] = await Promise.all([
    listAutomationsForStore(store.id),
    getStoreMessagingView(store.id)
  ]);
  const warning = schedulerWarning(getSchedulerHealth());
  const anyOn = automations.some((automation) => automation.enabled);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page">
        <div className="flex flex-wrap items-center gap-4">
          <div className="catalog-page-heading">
            <h1>SMS Automations</h1>
            {/* Writing one is the campaign workspace; switching one on is what this key buys. */}
            <FeatureGate feature="sms_automation" storeId={store.id} />
          </div>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Link
                className="inline-flex items-center gap-1 rounded-lg border border-[#7c3aed] bg-white px-3.5 py-2.5 text-sm font-medium text-[#6d3cf5] hover:bg-[#f7f3ff]"
                href="/dashboard/marketing/automations/new"
              >
                <Plus aria-hidden="true" className="h-4 w-4" /> New automation
              </Link>
              <Link
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e3f1] bg-white px-3.5 py-2.5 text-sm font-medium text-[#555762] hover:bg-[#f7f7fb]"
                href="/dashboard/marketing/automations/new?preset=due"
              >
                <HandCoins aria-hidden="true" className="h-4 w-4" /> Due reminder
              </Link>
            </div>
          ) : null}
        </div>

        <p className="m-0 max-w-3xl text-sm leading-6 text-[#777985]">
          Messages that send themselves every 3 days, every week or every month: a reminder to
          customers who still owe, a monthly offer, a nudge to people who stopped ordering. Each run
          appears in{" "}
          <Link
            className="font-medium text-[#6d3cf5] hover:underline"
            href="/dashboard/marketing/campaigns"
          >
            Campaigns
          </Link>{" "}
          with exactly who it reached.
        </p>

        {params.deleted ? <p className="success-message">Automation deleted.</p> : null}

        {!messaging.smsEnabled ? (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            SMS is switched off for your store, so no automation will send until you turn it on in{" "}
            <Link className="font-semibold underline" href="/dashboard/settings/sms">
              Settings &gt; SMS
            </Link>
            .
          </p>
        ) : null}
        {warning && anyOn ? (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {warning}
          </p>
        ) : null}

        <section className="flex min-h-[420px] flex-col rounded-xl border border-[#ececf5] bg-white px-6 py-6 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
          {automations.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4 py-16 text-center">
              <div className="mb-6 grid h-28 w-28 place-items-center rounded-2xl bg-[#f3efff] text-[#7950f2]">
                <Repeat aria-hidden="true" className="h-14 w-14" />
              </div>
              <h2 className="m-0 text-xl font-semibold text-[#20212a]">No automations yet</h2>
              <p className="mt-4 max-w-md text-sm leading-6 text-[#85869a]">
                Start with a due reminder: every customer who still owes gets a message with their
                balance every 3 days, and stops getting it once they pay.
              </p>
              {canManage ? (
                <Link
                  className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-[#7c3aed] px-4 py-2.5 text-sm font-medium text-[#6d3cf5] hover:bg-[#f7f3ff]"
                  href="/dashboard/marketing/automations/new?preset=due"
                >
                  <HandCoins aria-hidden="true" className="h-4 w-4" /> Set up a due reminder
                </Link>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#eeeef5] text-[11px] uppercase tracking-wide text-[#85869a]">
                    <th className="py-3 pr-4 font-medium">Automation</th>
                    <th className="py-3 pr-4 font-medium">Who</th>
                    <th className="py-3 pr-4 font-medium">How often</th>
                    <th className="py-3 pr-4 font-medium">Next message</th>
                    <th className="py-3 pr-4 font-medium">Last run</th>
                    <th className="py-3 pr-4 font-medium">Status</th>
                    <th className="py-3 pl-4 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {automations.map((automation) => {
                    const rules = resolveAutomationRules(automation);

                    return (
                      <tr className="border-b border-[#f4f4f9] align-top" key={automation.id}>
                        <td className="max-w-[280px] py-4 pr-4">
                          <Link
                            className="font-semibold text-[#6d3cf5] hover:underline"
                            href={`/dashboard/marketing/automations/${automation.id}`}
                          >
                            {automation.name}
                          </Link>
                          <p className="m-0 mt-1 line-clamp-2 text-xs leading-5 text-[#85869a]">
                            {automation.body}
                          </p>
                        </td>
                        <td className="py-4 pr-4 text-[#30313d]">
                          {automation.audience?.name ??
                            (rules ? (
                              capitalise(describeAudienceRules(rules))
                            ) : (
                              <span className="text-rose-700">No audience — choose one</span>
                            ))}
                        </td>
                        <td className="py-4 pr-4 text-[#30313d]">
                          {AUTOMATION_FREQUENCY_LABELS[automation.frequency]}
                        </td>
                        <td className="whitespace-nowrap py-4 pr-4 text-[#30313d]">
                          {automation.enabled && automation.nextRunAt
                            ? formatMoment(automation.nextRunAt, timeZone)
                            : "—"}
                        </td>
                        <td className="max-w-[240px] py-4 pr-4 text-xs text-[#555762]">
                          {automation.lastRunAt ? (
                            <>
                              <span className="block whitespace-nowrap text-[#30313d]">
                                {formatMoment(automation.lastRunAt, timeZone)}
                              </span>
                              {automation.lastRunNote ? (
                                <span className="mt-0.5 block leading-5 text-[#85869a]">
                                  {automation.lastRunNote}
                                </span>
                              ) : null}
                            </>
                          ) : (
                            "Not run yet"
                          )}
                        </td>
                        <td className="py-4 pr-4">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${automation.enabled ? "bg-[#e5f8f2] text-[#119c73]" : "bg-[#f0f0f3] text-[#555762]"}`}
                          >
                            {automation.enabled ? "On" : "Off"}
                          </span>
                        </td>
                        <td className="py-4 pl-4 text-right">
                          <AutomationRowActions
                            automationId={automation.id}
                            canManage={canManage}
                            enabled={automation.enabled}
                            name={automation.name}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </DashboardShell>
  );
}

/**
 * Automations only ever run from the scheduler: unlike a campaign, there is no
 * page whose open tab can send one instead. So a missing scheduler is said out
 * loud here whenever anything is switched on.
 */
function schedulerWarning(health: ReturnType<typeof getSchedulerHealth>) {
  if (!health.configured) {
    return "CRON_SECRET is not set on this server, so automations will not send. The scheduler in deploy/campaign-scheduler.md has to be running for them.";
  }

  if (!health.seenRecently) {
    return "No scheduler has called in recently. If this server was just restarted you can ignore this; otherwise check the campaign scheduler timer, which is what sends automations.";
  }

  return null;
}

function formatMoment(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone
  }).format(date);
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
