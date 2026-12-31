import { runDueSocialPosts, type SocialSweepResult } from "./social-posts.service";

/**
 * What posts queued products when nobody is watching.
 *
 * A timer of its own, beside the campaign one and never part of it: a platform
 * that takes a minute to fetch four photos must not hold up a customer's SMS.
 * It is started by `instrumentation.ts` under the same rules, so in production
 * only, never under `next dev`, and not with `CAMPAIGN_SCHEDULER=off`.
 */

const TICK_EVERY_MS = 60_000;
const FIRST_TICK_MS = 20_000;

const globalForSocial = globalThis as unknown as { dashSocialSchedulerStarted?: boolean };

/** One sweep. Never throws, so the cron route's campaigns are not lost to it. */
export async function runSocialTick(): Promise<SocialSweepResult | null> {
  try {
    const result = await runDueSocialPosts({ budgetMs: 35_000 });

    if (result.attempted > 0 || result.abandoned > 0) {
      console.info(
        `[scheduler] social: ${result.attempted} posts attempted, ${result.abandoned} abandoned`
      );
    }

    return result;
  } catch (error) {
    console.error("[scheduler] social tick failed:", error);

    return null;
  }
}

export function startSocialScheduler() {
  if (globalForSocial.dashSocialSchedulerStarted) {
    return;
  }

  globalForSocial.dashSocialSchedulerStarted = true;
  book(FIRST_TICK_MS);
  console.info("[scheduler] posting new products to social media every minute");
}

/** The next tick is booked when the last one ends, so sweeps never pile up. */
function book(delayMs: number) {
  setTimeout(() => {
    void runSocialTick().finally(() => book(TICK_EVERY_MS));
  }, delayMs).unref();
}
