import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { listAudiences } from "../../../../../modules/campaigns/audience.service";
import { saveAutomationAction } from "../../../../../modules/campaigns/automation.actions";
import {
  AUTOMATION_FREQUENCY_LABELS,
  formatWallClock,
  instantToWallClock
} from "../../../../../modules/campaigns/automation.schedule";
import { resolveAutomationRules } from "../../../../../modules/campaigns/automation.schema";
import {
  getAutomationByIdForStore,
  getAutomationRuns
} from "../../../../../modules/campaigns/automation.service";
import { AutomationForm } from "../../../../../modules/campaigns/components/automation-form";
import { AutomationRowActions } from "../../../../../modules/campaigns/components/automation-row-actions";
import { listTemplates } from "../../../../../modules/campaigns/template.service";
import { listCoupons } from "../../../../../modules/coupons/coupon.service";
import { getStoreMessagingView } from "../../../../../modules/notifications/store-messaging.service";
import { receiptTimeZone } from "../../../../../modules/sales/sale-receipt";
import { getStoreAccess } from "../../../../../modules/stores/queries";

type AutomationPageProps = {
  params: Promise<{ automationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const RUN_STATUS_LABELS: Record<string, string> = {
  CANCELLED: "Cancelled",
  DRAFT: "Draft",
  FAILED: "Failed",
  PAUSED: "Paused",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  SENT: "Sent"
};

export default async function SmsAutomationPage({ params, searchParams }: AutomationPageProps) {
  const { canManage, store } = await getStoreAccess();
  const { automationId } = await params;
  const query = await searchParams;
  const automation = await getAutomationByIdForStore(store.id, automationId);

  if (!automation) {
    notFound();
  }

  const timeZone = receiptTimeZone(store.timezone);
  const [runs, coupons, audiences, templates, messaging] = await Promise.all([
    getAutomationRuns(store.id, automation.id),
    listCoupons(store.id, { status: "ACTIVE" }),
    listAudiences(store.id),
    listTemplates(store.id),
    getStoreMessagingView(store.id)
  ]);
  const couponOptions = coupons
    .filter((coupon) => coupon.redemptionState === "ACTIVE")
    .map((coupon) => ({ code: coupon.code, id: coupon.id }));

  // The attached coupon stays selectable even if it has stopped being usable,
  // so saving another change does not silently detach it.
  if (
    automation.couponId &&
    automation.coupon &&
    !couponOptions.some((option) => option.id === automation.couponId)
  ) {
    couponOptions.unshift({ code: automation.coupon.code, id: automation.couponId });
  }

  const rules = resolveAutomationRules(automation);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            className="text-sm text-[#6d3cf5] hover:underline"
            href="/dashboard/marketing/automations"
          >
            ← All automations
          </Link>
          <AutomationRowActions
            automationId={automation.id}
            canManage={canManage}
            enabled={automation.enabled}
            name={automation.name}
          />
        </div>

        {query.saved ? <p className="success-message">Automation saved.</p> : null}

        <section className="grid gap-3 rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)] sm:grid-cols-4">
          <Summary label="Status" value={automation.enabled ? "On" : "Off"} />
          <Summary label="How often" value={AUTOMATION_FREQUENCY_LABELS[automation.frequency]} />
          <Summary
            label="Next message"
            value={
              automation.enabled && automation.nextRunAt
                ? formatMoment(automation.nextRunAt, timeZone)
                : "—"
            }
          />
          <Summary
            detail={automation.lastRunNote}
            label="Last run"
            value={
              automation.lastRunAt ? formatMoment(automation.lastRunAt, timeZone) : "Not run yet"
            }
          />
        </section>

        {canManage ? (
          <AutomationForm
            action={saveAutomationAction.bind(null, automation.id)}
            audiences={audiences.map((audience) => ({
              id: audience.id,
              name: audience.name,
              summary: audience.summary
            }))}
            automation={{
              audienceId: automation.audienceId,
              body: automation.body,
              couponId: automation.couponId,
              enabled: automation.enabled,
              frequency: automation.frequency,
              name: automation.name,
              // A deleted saved audience leaves no rules: the builder starts
              // from "all customers", which the seller must save on purpose.
              rules: rules ?? [{ type: "all" }],
              startsAt: formatWallClock(instantToWallClock(automation.startsAt, timeZone))
            }}
            cancelHref="/dashboard/marketing/automations"
            coupons={couponOptions}
            currency={store.currency}
            heading={automation.name}
            // Remounted whenever the row changes, so switching it on or off with
            // the button above cannot leave the form's checkbox saying otherwise.
            key={automation.updatedAt.getTime()}
            smsEnabled={messaging.smsEnabled}
            templates={templates.map((template) => ({
              body: template.body,
              id: template.id,
              name: template.name
            }))}
            timeZone={timeZone}
          />
        ) : (
          <section className="grid gap-3 rounded-xl border border-[#ececf5] bg-white p-5">
            <h1 className="m-0 text-xl font-semibold">{automation.name}</h1>
            <p className="m-0 whitespace-pre-wrap rounded-lg bg-[#fafaff] px-4 py-3 text-sm leading-6 text-[#30313d]">
              {automation.body}
            </p>
            <p className="m-0 text-xs text-[#85869a]">
              Only the store owner or an admin can change this automation.
            </p>
          </section>
        )}

        <section className="overflow-hidden rounded-xl border border-[#ececf5] bg-white shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
          <header className="border-b border-[#ececf5] px-5 py-4">
            <h2 className="m-0 text-base font-semibold">Runs</h2>
          </header>
          <div className="p-5">
            {runs.length === 0 ? (
              <p className="m-0 text-sm text-[#85869a]">
                No messages sent yet. Each run will appear here and in Campaigns.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#eeeef5] text-[11px] uppercase tracking-wide text-[#85869a]">
                      <th className="py-2.5 pr-4 font-medium">Run</th>
                      <th className="py-2.5 pr-4 font-medium">Sent</th>
                      <th className="py-2.5 pr-4 font-medium">Status</th>
                      <th className="py-2.5 font-medium">Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr className="border-b border-[#f4f4f9]" key={run.id}>
                        <td className="py-2.5 pr-4">
                          <Link
                            className="font-medium text-[#6d3cf5] hover:underline"
                            href={`/dashboard/marketing/campaigns/${run.id}`}
                          >
                            {run.name}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-4 text-[#30313d]">
                          {run.sentCount} / {run.totalCount}
                          {run.failedCount > 0 ? (
                            <span className="ml-1.5 text-xs text-[#f05268]">
                              {run.failedCount} failed
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-4 text-[#555762]">
                          {RUN_STATUS_LABELS[run.status] ?? run.status}
                        </td>
                        <td className="py-2.5 text-xs text-[#555762]">
                          {formatMoment(run.createdAt, timeZone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </section>
    </DashboardShell>
  );
}

function Summary({
  detail,
  label,
  value
}: {
  detail?: string | null | undefined;
  label: string;
  value: string;
}) {
  return (
    <div className="grid content-start gap-1">
      <span className="text-xs font-semibold text-[#777985]">{label}</span>
      <strong className="text-sm text-[#20212a]">{value}</strong>
      {detail ? <span className="text-xs leading-5 text-[#85869a]">{detail}</span> : null}
    </div>
  );
}

function formatMoment(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone
  }).format(date);
}
