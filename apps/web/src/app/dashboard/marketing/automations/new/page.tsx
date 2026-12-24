import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { listAudiences } from "../../../../../modules/campaigns/audience.service";
import { saveAutomationAction } from "../../../../../modules/campaigns/automation.actions";
import { defaultStartsAt } from "../../../../../modules/campaigns/automation.schedule";
import { DUE_REMINDER_PRESET } from "../../../../../modules/campaigns/automation.schema";
import { AutomationForm } from "../../../../../modules/campaigns/components/automation-form";
import { AutomationManagerNotice } from "../../../../../modules/campaigns/components/automation-manager-notice";
import { listTemplates } from "../../../../../modules/campaigns/template.service";
import { listCoupons } from "../../../../../modules/coupons/coupon.service";
import { getStoreMessagingView } from "../../../../../modules/notifications/store-messaging.service";
import { receiptTimeZone } from "../../../../../modules/sales/sale-receipt";
import { getStoreAccess } from "../../../../../modules/stores/queries";

type NewAutomationPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function NewSmsAutomationPage({ searchParams }: NewAutomationPageProps) {
  const { canManage, store } = await getStoreAccess();

  if (!canManage) {
    return <AutomationManagerNotice storeSlug={store.slug} />;
  }

  const params = await searchParams;
  const timeZone = receiptTimeZone(store.timezone);
  const [coupons, audiences, templates, messaging] = await Promise.all([
    listCoupons(store.id, { status: "ACTIVE" }),
    listAudiences(store.id),
    listTemplates(store.id),
    getStoreMessagingView(store.id)
  ]);
  const duePreset = params.preset === "due";

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <AutomationForm
          action={saveAutomationAction.bind(null, null)}
          audiences={audiences.map((audience) => ({
            id: audience.id,
            name: audience.name,
            summary: audience.summary
          }))}
          automation={{
            audienceId: null,
            body: duePreset ? DUE_REMINDER_PRESET.body : "",
            couponId: null,
            // Off until the seller has read what it will send and switches it on.
            enabled: false,
            frequency: duePreset ? DUE_REMINDER_PRESET.frequency : "WEEKLY",
            name: duePreset ? DUE_REMINDER_PRESET.name : "",
            rules: duePreset ? [...DUE_REMINDER_PRESET.rules] : [{ type: "all" }],
            startsAt: defaultStartsAt(new Date(), timeZone)
          }}
          cancelHref="/dashboard/marketing/automations"
          coupons={coupons
            .filter((coupon) => coupon.redemptionState === "ACTIVE")
            .map((coupon) => ({ code: coupon.code, id: coupon.id }))}
          currency={store.currency}
          heading={duePreset ? "New due reminder" : "New SMS automation"}
          smsEnabled={messaging.smsEnabled}
          templates={templates.map((template) => ({
            body: template.body,
            id: template.id,
            name: template.name
          }))}
          timeZone={timeZone}
        />
      </section>
    </DashboardShell>
  );
}
