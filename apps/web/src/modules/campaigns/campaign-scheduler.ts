import { runDueAutomations, type AutomationSweepResult } from "./automation.service";
import { runDueCampaigns, type CampaignSweepResult } from "./campaign-delivery.service";
import { recordSchedulerTick, schedulerState } from "./campaign-scheduler.health";

/**
 * What sends scheduled campaigns and SMS automations when nobody is watching.
 *
 * The web server runs this itself, on a timer started from `instrumentation.ts`,
 * so a deployment needs no cron line and no secret for "send it later" to work.
 * `/api/cron/campaigns` runs the same tick for anyone who would rather drive it
 * from outside. Both at once is safe: a run and a recipient are each claimed by
 * a conditional update, never by there being only one scheduler.
 */

const TICK_EVERY_MS = 60_000;
/** Work was left when the budget ran out: carry on rather than wait a minute. */
const TICK_AGAIN_MS = 1_000;
/** Lets the server answer its first requests before the first sweep. */
const FIRST_TICK_MS = 10_000;

export type SchedulerTickResult = CampaignSweepResult & { automations: AutomationSweepResult };

export async function runSchedulerTick(): Promise<SchedulerTickResult> {
  // Recorded before the sweep: the question it answers is "is a scheduler
  // running", which is true even on a tick that finds nothing or fails.
  recordSchedulerTick();

  // SMS automations first: a run that comes due turns into an ordinary SENDING
  // campaign, which the campaign sweep below then starts sending on this tick.
  const automations = await runDueAutomations();

  if (automations.started.length > 0 || automations.skipped > 0) {
    console.info(
      `[scheduler] automations: ${automations.started.length} runs started, ${automations.skipped} came due and sent nothing`
    );
  }

  // Kept under the cron route's `maxDuration`, so a sweep returns a result
  // rather than being cut off mid-batch.
  const campaigns = await runDueCampaigns({ budgetMs: 40_000 });

  if (campaigns.promoted.length > 0 || campaigns.held > 0 || campaigns.batches > 0) {
    console.info(
      `[scheduler] campaigns: promoted ${campaigns.promoted.length}, held ${campaigns.held}, ${campaigns.batches} batches, ${campaigns.attempted} messages attempted, ${campaigns.completed.length} finished${campaigns.truncated ? " (budget reached, more pending)" : ""}`
    );
  }

  return { automations, ...campaigns };
}

/**
 * Starts the timer, once per process. Each tick is booked only after the last
 * one ends, so a slow gateway can never pile sweeps on top of each other.
 */
export function startCampaignScheduler() {
  if (schedulerState.started) {
    return;
  }

  schedulerState.started = true;
  book(FIRST_TICK_MS);
  console.info("[scheduler] sending scheduled campaigns and SMS automations every minute");
}

function book(delayMs: number) {
  // unref: a waiting timer must not keep a stopping server alive.
  setTimeout(() => void tick(), delayMs).unref();
}

async function tick() {
  let next = TICK_EVERY_MS;

  try {
    if ((await runSchedulerTick()).truncated) {
      next = TICK_AGAIN_MS;
    }
  } catch (error) {
    // A database that is restarting must not end the timer with it.
    console.error("[scheduler] tick failed:", error);
  }

  book(next);
}
