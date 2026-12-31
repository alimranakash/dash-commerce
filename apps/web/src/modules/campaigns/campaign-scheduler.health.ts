/**
 * Whether anything is sending scheduled messages, and what to tell a seller
 * when nothing is.
 *
 * Kept on `globalThis` because the timer lives in the instrumentation bundle
 * and the pages that ask live in others: a module-level variable would be a
 * separate copy in each, and every page would report a dead scheduler.
 *
 * In memory on purpose. It is a liveness hint, not a record, and this project
 * runs one server process (see `deploy/dash-web.service`).
 */
type SchedulerState = { lastTickAt: Date | null; started: boolean };

const globalForScheduler = globalThis as unknown as { dashCampaignScheduler?: SchedulerState };

export const schedulerState = (globalForScheduler.dashCampaignScheduler ??= {
  lastTickAt: null,
  started: false
});

export function recordSchedulerTick() {
  schedulerState.lastTickAt = new Date();
}

const STALE_AFTER_MS = 10 * 60 * 1000;

/**
 * Whether this server should send on its own. Production only: a developer's
 * machine is often pointed at a database with a live SMS gateway, and starting
 * `next dev` must never text real customers. `CAMPAIGN_SCHEDULER=off` is for a
 * second server on the same database, or one that is driven from outside.
 */
export function schedulerAllowed(env: Record<string, string | undefined>) {
  return (
    env.NODE_ENV === "production" &&
    env.NEXT_PHASE !== "phase-production-build" &&
    env.CAMPAIGN_SCHEDULER?.trim().toLowerCase() !== "off"
  );
}

/** Null while scheduled sending works; otherwise a sentence a seller can act on. */
export function schedulerWarning(
  what: "automations" | "campaign",
  state: SchedulerState = schedulerState,
  now = new Date()
) {
  const ticking =
    state.lastTickAt !== null && now.getTime() - state.lastTickAt.getTime() < STALE_AFTER_MS;

  // Started but not ticked yet is the first seconds after a restart, not a fault.
  if (ticking || (state.started && state.lastTickAt === null)) {
    return null;
  }

  return what === "campaign"
    ? "Automatic sending is not running on this server, so a scheduled campaign will wait until you open it and send it yourself."
    : "Automatic sending is not running on this server, so automations will not send until it is.";
}
