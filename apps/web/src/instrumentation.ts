/**
 * Runs once when the server starts. It starts the two schedulers, so campaigns,
 * SMS automations and social posts go out without a cron line on the host.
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

      const { startSocialScheduler } = await import("./modules/social-posting/social-scheduler");

      startSocialScheduler();
    } catch (error) {
      // An error thrown here stops the server from starting, and a shop that
      // is down is worse than one whose campaigns are late.
      console.error("[scheduler] could not start:", error);
    }
  }
}
