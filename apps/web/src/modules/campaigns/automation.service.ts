import { prisma, PrismaValues } from "@dash/db";
import { hasPlanFeature } from "../billing/subscription-limits";
import { isStoreSmsEnabled } from "../notifications/store-messaging.service";
import { receiptTimeZone } from "../sales/sale-receipt";
import {
  automationRunRules,
  automationSchema,
  resolveAutomationRules,
  type AutomationFormInput
} from "./automation.schema";
import {
  claimAutomationRun,
  createAutomationRecord,
  deleteAutomationRecord,
  findDueAutomations,
  getAutomationByIdForStore,
  getAutomationRuns,
  listAutomationsForStore,
  recordAutomationRun,
  updateAutomationRecord
} from "./automation.repository";
import {
  instantToWallClock,
  nextRunAfter,
  occurrenceFrom,
  parseWallClock,
  wallClockToInstant
} from "./automation.schedule";
import { checkCampaignAllowance, LATE_SEND_LIMIT_MS } from "./campaign-delivery.service";
import { findUnfillablePlaceholders } from "./campaign-message";
import {
  createCampaignRecord,
  getCampaignRecipientCounts,
  updateCampaignRecord
} from "./campaign.repository";
import { materialiseCampaignRecipients, previewAudienceReach } from "./campaign.service";

/**
 * SMS automations: a campaign that sends itself again every few days.
 *
 * An automation never sends a message itself. When its time comes, the
 * scheduler turns it into an ordinary campaign — recipients frozen at that
 * moment, the store's allowance checked, opt-outs applied — and the campaign
 * runner sends it like any other. So everything that is true of a campaign is
 * true of every run, and each run is in the Campaigns list with its own
 * recipients and results.
 */

export { getAutomationByIdForStore, getAutomationRuns, listAutomationsForStore };

export class AutomationError extends Error {
  readonly field: string;

  constructor(message: string, field = "form") {
    super(message);
    this.name = "AutomationError";
    this.field = field;
  }
}

/** Creates an automation (no id) or rewrites one, then works out its next run. */
export async function saveAutomation(
  storeId: string,
  storeTimeZone: string | null | undefined,
  automationId: string | null,
  input: AutomationFormInput
) {
  const data = automationSchema.parse(input);
  const timeZone = receiptTimeZone(storeTimeZone);
  const anchor = parseWallClock(data.startsAt);

  if (!anchor) {
    throw new AutomationError("Pick the date and time of the first message.", "startsAt");
  }

  await assertCouponBelongsToStore(storeId, data.couponId);
  await assertAudienceBelongsToStore(storeId, data.audienceId);

  const [unfillable] = findUnfillablePlaceholders(data.body, { hasCoupon: Boolean(data.couponId) });

  if (unfillable) {
    throw new AutomationError(
      `The message uses {{${unfillable}}} but no coupon is attached — it would go out as written.`,
      "body"
    );
  }

  const fields = {
    // A saved audience or rules of its own, never both; the unchosen one is
    // written as null so switching between them cannot leave a stale link.
    audienceId: data.audienceId ?? null,
    body: data.body,
    couponId: data.couponId ?? null,
    enabled: data.enabled,
    frequency: data.frequency,
    name: data.name,
    nextRunAt: data.enabled ? occurrenceFrom(anchor, data.frequency, timeZone, new Date()) : null,
    rules: data.audienceId ? PrismaValues.DbNull : (data.rules ?? [{ type: "all" as const }]),
    startsAt: wallClockToInstant(anchor, timeZone)
  };

  if (!automationId) {
    return createAutomationRecord({ ...fields, storeId });
  }

  const saved = await updateAutomationRecord(storeId, automationId, fields);

  if (!saved) {
    throw new AutomationError("Automation not found.");
  }

  return saved;
}

/** Switches an automation on (from its next run still ahead) or off. */
export async function setAutomationEnabled(
  storeId: string,
  storeTimeZone: string | null | undefined,
  automationId: string,
  enabled: boolean
) {
  const automation = await getAutomationByIdForStore(storeId, automationId);

  if (!automation) {
    throw new AutomationError("Automation not found.");
  }

  const timeZone = receiptTimeZone(storeTimeZone);
  const anchor = instantToWallClock(automation.startsAt, timeZone);

  return updateAutomationRecord(storeId, automationId, {
    enabled,
    nextRunAt: enabled ? occurrenceFrom(anchor, automation.frequency, timeZone, new Date()) : null
  });
}

/** Removes the automation. The campaigns it already ran stay, as history. */
export async function deleteAutomation(storeId: string, automationId: string) {
  const result = await deleteAutomationRecord(storeId, automationId);

  if (result.count === 0) {
    throw new AutomationError("Automation not found.");
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Running                                    */
/* -------------------------------------------------------------------------- */

export type AutomationSweepResult = {
  /** Runs that produced a campaign, which the same tick's campaign sweep then sends. */
  started: string[];
  /** Runs that came due and sent nothing, each with its reason recorded on the automation. */
  skipped: number;
};

/**
 * Starts every automation whose time has come. Called by the scheduler
 * (`runSchedulerTick`) just before it advances running campaigns, so a run
 * started here begins sending on the same tick.
 *
 * Each due automation is claimed by moving its `nextRunAt` to the next run
 * still ahead *before* anything is sent, so a run that fails, a slow tick
 * overlapping the next one, or a server that was down for a week can never
 * make one automation send twice — at worst a run is skipped, never doubled.
 * A run more than `LATE_SEND_LIMIT_MS` late is one of those: it is claimed and
 * noted, and the next one goes out on its own day.
 */
export async function runDueAutomations(
  now = new Date(),
  maxAutomations = 20
): Promise<AutomationSweepResult> {
  const result: AutomationSweepResult = { skipped: 0, started: [] };
  const due = await findDueAutomations(now, maxAutomations);

  for (const automation of due) {
    if (!automation.nextRunAt) {
      continue;
    }

    const timeZone = receiptTimeZone(automation.store.timezone);
    const anchor = instantToWallClock(automation.startsAt, timeZone);
    const claimed = await claimAutomationRun(
      automation.id,
      automation.nextRunAt,
      nextRunAfter(anchor, automation.frequency, timeZone, now)
    );

    if (!claimed) {
      continue;
    }

    if (now.getTime() - automation.nextRunAt.getTime() > LATE_SEND_LIMIT_MS) {
      await recordAutomationRun(
        automation.id,
        now,
        "Skipped: automatic sending was not running when this was due. The next one goes out on schedule."
      );
      result.skipped += 1;
      continue;
    }

    let outcome: RunOutcome;

    try {
      outcome = await runAutomationOnce(automation, now, timeZone);
    } catch (error) {
      console.error(`[automations] run of ${automation.id} failed:`, error);
      outcome = {
        note: `Failed: ${error instanceof Error ? error.message : "the run could not start."}`
      };
    }

    await recordAutomationRun(automation.id, now, outcome.note);

    if (outcome.campaignId) {
      result.started.push(outcome.campaignId);
    } else {
      result.skipped += 1;
    }
  }

  return result;
}

type RunOutcome = { campaignId?: string; note: string };

type DueAutomation = Awaited<ReturnType<typeof findDueAutomations>>[number];

/**
 * One run: every check a person would make before pressing Send, then a
 * campaign. A run that should not send says why in `lastRunNote` and leaves the
 * automation on, so the next run tries again once the reason has gone.
 */
async function runAutomationOnce(
  automation: DueAutomation,
  now: Date,
  timeZone: string
): Promise<RunOutcome> {
  const { storeId } = automation;

  // Re-checked on every run rather than trusted from the switch: a store that
  // downgraded keeps its automation, but it stops sending.
  if (!(await hasPlanFeature(storeId, "sms_automation"))) {
    return { note: "Not sent: the store's plan does not include SMS Automation." };
  }

  if (!(await isStoreSmsEnabled(storeId))) {
    return { note: "Not sent: SMS is switched off in Settings > SMS." };
  }

  const saved = resolveAutomationRules(automation);

  if (!saved) {
    return { note: "Not sent: its saved audience no longer exists. Choose who it goes to." };
  }

  if (
    findUnfillablePlaceholders(automation.body, { hasCoupon: Boolean(automation.couponId) })
      .length > 0
  ) {
    return { note: "Not sent: the message uses {{coupon_code}} but its coupon was removed." };
  }

  const rules = automationRunRules(saved, automation.body);
  const reach = await previewAudienceReach(storeId, rules, "SMS");

  if (reach.reachable === 0) {
    return { note: "Nobody matched this time, so nothing was sent." };
  }

  const allowance = await checkCampaignAllowance(storeId, automation.body, reach.reachable);

  if (!allowance.sufficient) {
    return {
      note: `Not sent: this run needs ${allowance.required.toLocaleString("en")} SMS and the plan has ${(allowance.remaining ?? 0).toLocaleString("en")} left this month.`
    };
  }

  const campaign = await createCampaignRecord({
    audienceId: null,
    audienceSnapshot: rules,
    automationId: automation.id,
    body: automation.body,
    channel: "SMS",
    couponId: automation.couponId,
    name: `${automation.name} · ${runLabel(now, timeZone)}`,
    status: "DRAFT",
    storeId
  });

  await materialiseCampaignRecipients(storeId, campaign.id, rules, "SMS");

  const counts = await getCampaignRecipientCounts(campaign.id);

  if (counts.total === 0) {
    // Everyone matched a moment ago and nobody does now: close the empty run
    // rather than leave a campaign that never finishes.
    await updateCampaignRecord(storeId, campaign.id, {
      completedAt: now,
      errorMessage: "Nobody was left to message when the list was built.",
      status: "CANCELLED"
    });

    return { note: "Nobody matched this time, so nothing was sent." };
  }

  await updateCampaignRecord(storeId, campaign.id, {
    errorMessage: null,
    startedAt: now,
    status: "SENDING"
  });

  return {
    campaignId: campaign.id,
    note: `Started for ${counts.total.toLocaleString("en")} ${counts.total === 1 ? "customer" : "customers"}.`
  };
}

/** "24 Dec 2026", in the store's own calendar: the suffix a run's campaign is named with. */
function runLabel(now: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone,
    year: "numeric"
  }).format(now);
}

async function assertCouponBelongsToStore(storeId: string, couponId: string | undefined) {
  if (!couponId) {
    return;
  }

  const coupon = await prisma.coupon.findFirst({
    where: { id: couponId, storeId },
    select: { id: true }
  });

  if (!coupon) {
    throw new AutomationError("That coupon does not belong to this store.", "couponId");
  }
}

async function assertAudienceBelongsToStore(storeId: string, audienceId: string | undefined) {
  if (!audienceId) {
    return;
  }

  const audience = await prisma.campaignAudience.findFirst({
    where: { id: audienceId, storeId },
    select: { id: true }
  });

  if (!audience) {
    throw new AutomationError("That audience does not belong to this store.", "audienceId");
  }
}
