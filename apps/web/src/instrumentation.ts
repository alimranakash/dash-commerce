/**
 * Runs once when the server starts. Its one job is the campaign scheduler, so
 * scheduled campaigns and SMS automations send without a cron line on the host.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      // Reads the root .env the same way the rest of the app does.
      await import("./lib/env");

      const { schedulerAllowed } = await import("./modules/campaigns/campaign-scheduler.health");

      if (!schedulerAllowed(process.env)) {
        return;
      }

      const { startCampaignScheduler } = await import("./modules/campaigns/campaign-scheduler");

      startCampaignScheduler();
    } catch (error) {
      // An error thrown here stops the server from starting, and a shop that
      // is down is worse than one whose campaigns are late.
      console.error("[scheduler] could not start:", error);
    }
  }
}
