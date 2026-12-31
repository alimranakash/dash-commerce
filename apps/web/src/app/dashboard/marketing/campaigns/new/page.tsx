import { DashboardShell } from "../../../../../components/dashboard/dashboard-shell";
import { CampaignForm } from "../../../../../modules/campaigns/components/campaign-form";
import { createCampaignFormAction } from "../../../../../modules/campaigns/campaign.actions";
import { listAudiences } from "../../../../../modules/campaigns/audience.service";
import { DUE_REMINDER_PRESET } from "../../../../../modules/campaigns/automation.schema";
import { findReadyMessage } from "../../../../../modules/campaigns/campaign-ready-messages";
import { listTemplates } from "../../../../../modules/campaigns/template.service";
import { listCoupons } from "../../../../../modules/coupons/coupon.service";
import { requireStore } from "../../../../../modules/stores/queries";

type CreateCampaignPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function CreateCampaignPage({ searchParams }: CreateCampaignPageProps) {
  const store = await requireStore();
  const params = await searchParams;
  const [coupons, audiences, templates] = await Promise.all([
    listCoupons(store.id, { status: "ACTIVE" }),
    listAudiences(store.id),
    listTemplates(store.id)
  ]);

  // Only codes that would actually work if a shopper used one today. Offering an
  // expired coupon to attach to a campaign is offering a broken message.
  const usable = coupons.filter((coupon) => coupon.redemptionState === "ACTIVE");
  // "Message everyone who owes, once, now": the due reminder's message and
  // segment, as a draft the seller reads before anything is sent.
  const duePreset = params.preset === "due";
  // "Use in বাংলা" on the Templates page: a ready message, in that language.
  const ready = typeof params.ready === "string" ? findReadyMessage(params.ready) : null;

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="resource-page max-w-none">
        <CampaignForm
          action={createCampaignFormAction}
          audiences={audiences.map((audience) => ({
            id: audience.id,
            name: audience.name,
            summary: audience.summary
          }))}
          {...(duePreset
            ? {
                campaign: {
                  body: DUE_REMINDER_PRESET.body,
                  name: DUE_REMINDER_PRESET.name,
                  rules: [...DUE_REMINDER_PRESET.rules]
                }
              }
            : ready
              ? {
                  campaign: {
                    body: ready.text[params.lang === "en" ? "en" : "bn"],
                    name: ready.label
                  }
                }
              : {})}
          cancelHref="/dashboard/marketing/campaigns"
          coupons={usable.map((coupon) => ({ code: coupon.code, id: coupon.id }))}
          currency={store.currency}
          heading={duePreset ? "Send a due reminder" : "Create Campaign"}
          templates={templates.map((template) => ({
            body: template.body,
            id: template.id,
            name: template.name
          }))}
        />
      </section>
    </DashboardShell>
  );
}
