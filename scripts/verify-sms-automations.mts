/**
 * SMS automations and due reminders check.
 *
 * There is no test runner in this repo, so this is the executable check for
 * Marketing > SMS Automations and the due reminder — without a database.
 *
 * Covers:
 * - the schedule is reckoned on the store's wall clock: every 3 days, weekly
 *   and monthly keep the seller's time of day across DST, a monthly run on the
 *   31st clamps to the month's end and comes back, a missed run is skipped
 *   rather than sent late, and the next run is always strictly after now;
 * - "owes" is one definition (completed sales with a balance) shared by the
 *   audience rule and the sender, a campaign is a due reminder when its rules
 *   ask for debtors or its message quotes {{due_amount}}, and the amount is
 *   written in GSM-7 so an English reminder stays one segment;
 * - an automation whose audience disappeared resolves to nobody, never to
 *   every customer, and a message quoting the due only goes to debtors;
 * - a message is Bangla or English by what is written in it, the due reminder
 *   exists in both, and the amount and a missing name follow the message;
 * - the server sends on its own timer in production and never in development,
 *   a page says so when nothing is sending, and what is hours late is skipped
 *   or held for a person rather than sent;
 * - the wiring: the sender re-checks each due before sending, the scheduler
 *   claims a run before running it and runs automations before campaigns, the
 *   plan and the SMS master switch are re-read on every run, switching on is
 *   the only gated write, and only an owner or admin can make any of them.
 *
 * Run with: npm run verify:sms-automations
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  audienceRulesSchema,
  describeAudienceRules,
  resolveCampaignRules
} from "../apps/web/src/modules/campaigns/audience.schema";
import {
  addPeriods,
  defaultStartsAt,
  formatWallClock,
  instantToWallClock,
  nextRunAfter,
  occurrenceFrom,
  parseWallClock,
  wallClockToInstant,
  type WallClock
} from "../apps/web/src/modules/campaigns/automation.schedule";
import {
  automationRunRules,
  automationSchema,
  DUE_REMINDER_PRESET,
  resolveAutomationRules
} from "../apps/web/src/modules/campaigns/automation.schema";
import {
  campaignDueThresholdCents,
  formatBanglaAmount,
  formatDueAmount,
  formatDueAmountFor,
  moneyCents,
  outstandingSaleWhere
} from "../apps/web/src/modules/campaigns/campaign-due";
import {
  DUE_REMINDER_MESSAGES,
  MESSAGE_EXAMPLES,
  messageLanguage
} from "../apps/web/src/modules/campaigns/campaign-language";
import {
  isOwnMessage,
  messageInLanguage,
  needsCoupon,
  READY_MESSAGES
} from "../apps/web/src/modules/campaigns/campaign-ready-messages";
import {
  schedulerAllowed,
  schedulerWarning
} from "../apps/web/src/modules/campaigns/campaign-scheduler.health";
import {
  findCampaignPlaceholders,
  renderCampaignBody
} from "../apps/web/src/modules/campaigns/campaign-message";
import { countSmsSegments } from "../apps/web/src/modules/campaigns/campaign.schema";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

function same(label: string, actual: unknown, expected: unknown) {
  const a = actual instanceof Date ? actual.toISOString() : JSON.stringify(actual);
  const e = expected instanceof Date ? expected.toISOString() : JSON.stringify(expected);

  check(label, a === e, `got ${a}, expected ${e}`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const DHAKA = "Asia/Dhaka";
const NEW_YORK = "America/New_York";
const wall = (value: string) => parseWallClock(value) as WallClock;
const at = (iso: string) => new Date(iso);

{
  section("wall-clock times");
  same("a real minute parses", parseWallClock("2026-12-24T10:00"), {
    day: 24,
    hour: 10,
    minute: 0,
    month: 12,
    year: 2026
  });
  check("30 February is refused", parseWallClock("2026-02-30T10:00") === null);
  check("hour 24 is refused", parseWallClock("2026-12-24T24:00") === null);
  check("a date without a time is refused", parseWallClock("2026-12-24") === null);
  same(
    "10:00 in Dhaka is 04:00 UTC",
    wallClockToInstant(wall("2026-12-24T10:00"), DHAKA),
    at("2026-12-24T04:00:00.000Z")
  );
  same(
    "02:00 in Dhaka is the evening before in UTC",
    wallClockToInstant(wall("2026-12-25T02:00"), DHAKA),
    at("2026-12-24T20:00:00.000Z")
  );
  same(
    "an instant reads back as the wall clock it was made from",
    formatWallClock(instantToWallClock(wallClockToInstant(wall("2027-01-31T23:45"), DHAKA), DHAKA)),
    "2027-01-31T23:45"
  );
  same(
    "winter 10:00 in New York is 15:00 UTC",
    wallClockToInstant(wall("2027-03-07T10:00"), NEW_YORK),
    at("2027-03-07T15:00:00.000Z")
  );
  same(
    "summer 10:00 in New York is 14:00 UTC",
    wallClockToInstant(wall("2027-03-14T10:00"), NEW_YORK),
    at("2027-03-14T14:00:00.000Z")
  );
}

{
  section("periods");
  const anchor = wall("2026-12-24T10:00");

  same(
    "every 3 days: the next is the 27th",
    formatWallClock(addPeriods(anchor, "EVERY_3_DAYS", 1)),
    "2026-12-27T10:00"
  );
  same(
    "every 3 days crosses the year",
    formatWallClock(addPeriods(anchor, "EVERY_3_DAYS", 3)),
    "2027-01-02T10:00"
  );
  same(
    "weekly: the next is the 31st",
    formatWallClock(addPeriods(anchor, "WEEKLY", 1)),
    "2026-12-31T10:00"
  );
  same(
    "monthly: the next is 24 January",
    formatWallClock(addPeriods(anchor, "MONTHLY", 1)),
    "2027-01-24T10:00"
  );

  const endOfMonth = wall("2027-01-31T10:00");

  same(
    "a run on the 31st goes out on 28 February",
    formatWallClock(addPeriods(endOfMonth, "MONTHLY", 1)),
    "2027-02-28T10:00"
  );
  same(
    "…and on 31 March again, not the 28th for good",
    formatWallClock(addPeriods(endOfMonth, "MONTHLY", 2)),
    "2027-03-31T10:00"
  );
  same(
    "…and on 29 February in a leap year",
    formatWallClock(addPeriods(endOfMonth, "MONTHLY", 13)),
    "2028-02-29T10:00"
  );
  same(
    "twelve months is the same day next year",
    formatWallClock(addPeriods(anchor, "MONTHLY", 12)),
    "2027-12-24T10:00"
  );

  const beforeDst = wall("2027-03-07T10:00");
  const weekLater = wallClockToInstant(addPeriods(beforeDst, "WEEKLY", 1), NEW_YORK);

  same(
    "weekly across a DST change keeps 10:00 local",
    formatWallClock(instantToWallClock(weekLater, NEW_YORK)),
    "2027-03-14T10:00"
  );
  check(
    "…which is 167 hours later, not 168",
    weekLater.getTime() - wallClockToInstant(beforeDst, NEW_YORK).getTime() === 167 * 60 * 60 * 1000
  );
}

{
  section("the next run");
  const anchor = wall("2026-12-01T10:00");
  const anchorAt = wallClockToInstant(anchor, DHAKA);

  same(
    "an anchor still ahead is the first run",
    occurrenceFrom(anchor, "WEEKLY", DHAKA, at("2026-11-20T00:00:00Z")),
    anchorAt
  );
  same(
    "an anchor exactly now is the first run",
    occurrenceFrom(anchor, "WEEKLY", DHAKA, anchorAt),
    anchorAt
  );
  same(
    "missed runs are skipped: 1, 4, …, 19 December have passed on the 20th, so the 22nd is next",
    occurrenceFrom(
      anchor,
      "EVERY_3_DAYS",
      DHAKA,
      wallClockToInstant(wall("2026-12-20T12:00"), DHAKA)
    ),
    wallClockToInstant(wall("2026-12-22T10:00"), DHAKA)
  );
  same(
    "the run after one happening now is strictly later",
    nextRunAfter(anchor, "WEEKLY", DHAKA, anchorAt),
    wallClockToInstant(wall("2026-12-08T10:00"), DHAKA)
  );
  same(
    "a tick a minute late still moves on a whole period",
    nextRunAfter(anchor, "MONTHLY", DHAKA, new Date(anchorAt.getTime() + 60_000)),
    wallClockToInstant(wall("2027-01-01T10:00"), DHAKA)
  );
  same(
    "a years-old monthly anchor jumps straight to the next one",
    occurrenceFrom(wall("2020-01-15T10:00"), "MONTHLY", DHAKA, at("2026-12-24T00:00:00Z")),
    wallClockToInstant(wall("2027-01-15T10:00"), DHAKA)
  );
  same(
    "a years-old 3-day anchor lands on its own cadence",
    formatWallClock(
      instantToWallClock(
        occurrenceFrom(wall("2024-01-01T09:30"), "EVERY_3_DAYS", DHAKA, at("2026-12-24T00:00:00Z")),
        DHAKA
      )
    ),
    "2026-12-25T09:30"
  );

  for (const frequency of ["EVERY_3_DAYS", "WEEKLY", "MONTHLY"] as const) {
    let ok = true;
    let now = at("2026-12-24T05:17:00Z");

    for (let step = 0; step < 40; step += 1) {
      const next = nextRunAfter(anchor, frequency, DHAKA, now);
      const local = instantToWallClock(next, DHAKA);

      if (next.getTime() <= now.getTime() || local.hour !== 10 || local.minute !== 0) {
        ok = false;
        break;
      }

      now = next;
    }

    check(`${frequency}: 40 runs in a row each move forward and land on 10:00`, ok);
  }

  same(
    "the form defaults to tomorrow at 10:00, store time",
    defaultStartsAt(at("2026-12-24T12:00:00Z"), DHAKA),
    "2026-12-25T10:00"
  );
  same(
    "…tomorrow by the store's calendar, not the server's",
    defaultStartsAt(at("2026-12-24T20:00:00Z"), DHAKA),
    "2026-12-26T10:00"
  );
  same(
    "…across a month end",
    defaultStartsAt(at("2026-12-31T06:00:00Z"), DHAKA),
    "2027-01-01T10:00"
  );
}

{
  section("what a customer owes");
  same("owes = completed sales with a balance, in this store", outstandingSaleWhere("store-1"), {
    dueAmount: { gt: 0 },
    status: "COMPLETED",
    storeId: "store-1"
  });
  check(
    "a campaign about nothing owed is not a due reminder",
    campaignDueThresholdCents("Eid sale!", [{ type: "all" }]) === null
  );
  same(
    "the due rule alone: owing one cent qualifies",
    campaignDueThresholdCents("Hi", [{ minDue: 0, type: "has_due" }]),
    1
  );
  same(
    "quoting the due alone makes it a due reminder",
    campaignDueThresholdCents("You owe {{due_amount}}", [{ type: "all" }]),
    1
  );
  same(
    "a minimum is kept in cents",
    campaignDueThresholdCents("Hi", [{ minDue: 500, type: "has_due" }]),
    50_000
  );
  same(
    "the highest minimum wins, since rules are ANDed",
    campaignDueThresholdCents("Hi", [
      { minDue: 100, type: "has_due" },
      { minDue: 250.5, type: "has_due" }
    ]),
    25_050
  );
  same("a whole due reads without paisa", formatDueAmount(125_000, "BDT"), "BDT 1,250");
  same("a due with paisa shows them", formatDueAmount(125_050, "BDT"), "BDT 1,250.50");
  same("the code is upper-cased", formatDueAmount(9_900, "bdt"), "BDT 99");
  check(
    "the amount stays GSM-7, so it cannot make a message Unicode",
    !countSmsSegments(formatDueAmount(123_456_789, "BDT")).unicode
  );
  same("money becomes whole cents", moneyCents({ toString: () => "1250.5" }), 125_050);
  same("no money is zero", moneyCents(null), 0);
  same(
    "{{due_amount}} fills in",
    renderCampaignBody("Dear {{name}}, you owe {{due_amount}}.", {
      dueAmount: "BDT 1,250",
      name: "Rahim",
      storeName: "Worzen"
    }),
    "Dear Rahim, you owe BDT 1,250."
  );
  same(
    "…and without a figure it is left as written, never blank",
    renderCampaignBody("You owe {{due_amount}}.", { storeName: "Worzen" }),
    "You owe {{due_amount}}."
  );
}

{
  section("the due audience rule");
  check("has_due parses", audienceRulesSchema.safeParse([{ minDue: 0, type: "has_due" }]).success);
  check(
    "a negative minimum is refused",
    !audienceRulesSchema.safeParse([{ minDue: -1, type: "has_due" }]).success
  );
  check(
    "a minimum is required, so nothing is guessed",
    !audienceRulesSchema.safeParse([{ type: "has_due" }]).success
  );
  same(
    "described without a minimum",
    describeAudienceRules([{ minDue: 0, type: "has_due" }]),
    "owe money (due)"
  );
  same(
    "described with one",
    describeAudienceRules([{ minDue: 500, type: "has_due" }]),
    "owe 500 or more"
  );
  same(
    "resolveCampaignRules still lets a campaign's snapshot win",
    resolveCampaignRules({
      audience: { rules: [{ type: "all" }] },
      audienceSnapshot: [{ minDue: 0, type: "has_due" }]
    }),
    [{ minDue: 0, type: "has_due" }]
  );
}

{
  section("who an automation reaches");
  const due = [{ minDue: 0, type: "has_due" }];

  same(
    "a saved audience is followed",
    resolveAutomationRules({ audience: { rules: due }, rules: null }),
    due
  );
  same(
    "rules of its own apply without one",
    resolveAutomationRules({ audience: null, rules: due }),
    due
  );
  same(
    "a deleted audience resolves to nobody, never to everyone",
    resolveAutomationRules({ audience: null, rules: null }),
    null
  );
  same(
    "rules that no longer parse resolve to nobody",
    resolveAutomationRules({ audience: null, rules: [{ type: "nonsense" }] }),
    null
  );
  same(
    "a message quoting the due only goes to debtors",
    automationRunRules([{ type: "all" }], "You owe {{due_amount}}"),
    [{ minDue: 0, type: "has_due" }]
  );
  same(
    "…keeping the seller's other rules",
    automationRunRules([{ type: "has_ordered" }], "You owe {{due_amount}}"),
    [{ type: "has_ordered" }, { minDue: 0, type: "has_due" }]
  );
  same(
    "a due rule already there is left alone",
    automationRunRules(due as never, "You owe {{due_amount}}"),
    due
  );
  same(
    "a message about nothing owed is left alone",
    automationRunRules([{ type: "all" }], "Eid sale!"),
    [{ type: "all" }]
  );
}

{
  section("the automation form");
  const valid = {
    body: DUE_REMINDER_PRESET.body,
    enabled: false,
    frequency: "EVERY_3_DAYS",
    name: "Due reminder",
    rules: [...DUE_REMINDER_PRESET.rules],
    startsAt: "2026-12-25T10:00"
  };

  check("the due-reminder preset saves", automationSchema.safeParse(valid).success);
  check(
    "an unreal start is refused",
    !automationSchema.safeParse({ ...valid, startsAt: "2026-02-30T10:00" }).success
  );
  check(
    "an unknown frequency is refused",
    !automationSchema.safeParse({ ...valid, frequency: "HOURLY" }).success
  );
  check(
    "an empty message is refused",
    !automationSchema.safeParse({ ...valid, body: "  " }).success
  );

  const sample = renderCampaignBody(DUE_REMINDER_PRESET.body, {
    dueAmount: formatDueAmount(1_250_000, "BDT"),
    name: "Mohammad Rahim",
    storeName: "Worzen Fashion House"
  });
  const segments = countSmsSegments(sample);

  check("the preset is GSM-7, not Unicode", !segments.unicode);
  check(
    "…and a realistic one fits one segment",
    segments.segments === 1,
    `${sample.length} characters, ${segments.segments} segments`
  );
  same("the preset repeats every 3 days", DUE_REMINDER_PRESET.frequency, "EVERY_3_DAYS");
}

{
  section("Bangla or English");
  same("Bangla words make it Bangla", messageLanguage("প্রিয় {{name}}, Worzen"), "bn");
  same("Latin words make it English", messageLanguage("Dear {{name}}"), "en");
  same("placeholders alone decide nothing", messageLanguage("{{name}} {{due_amount}} 20%"), null);
  same("an empty box decides nothing", messageLanguage(""), null);

  for (const language of ["bn", "en"] as const) {
    same(
      `the ${language} reminder reads as ${language}`,
      messageLanguage(DUE_REMINDER_MESSAGES[language]),
      language
    );
    same(
      `…and names the customer, the shop and the due`,
      findCampaignPlaceholders(DUE_REMINDER_MESSAGES[language]).sort(),
      ["due_amount", "name", "store_name"]
    );
    same(
      `the ${language} example is in its own language`,
      messageLanguage(MESSAGE_EXAMPLES.offer[language]),
      language
    );
  }

  same(
    "switching a due reminder to Bangla swaps in the Bangla one",
    messageInLanguage(DUE_REMINDER_MESSAGES.en, "bn"),
    DUE_REMINDER_MESSAGES.bn
  );
  same("…and back", messageInLanguage(DUE_REMINDER_MESSAGES.bn, "en"), DUE_REMINDER_MESSAGES.en);
  same("any other message is not guessed at", messageInLanguage("Eid sale!", "bn"), "");
  same("a Bangla due", formatBanglaAmount(125_000, "BDT"), "১,২৫০ টাকা");
  same("…with paisa", formatBanglaAmount(125_050, "bdt"), "১,২৫০.৫০ টাকা");
  same("…in another currency keeps its code", formatBanglaAmount(9_900, "usd"), "৯৯ USD");
  same(
    "a Bangla message quotes the Bangla amount",
    formatDueAmountFor(DUE_REMINDER_MESSAGES.bn, 125_000, "BDT"),
    "১,২৫০ টাকা"
  );
  same(
    "an English one keeps the GSM-7 amount",
    formatDueAmountFor(DUE_REMINDER_MESSAGES.en, 125_000, "BDT"),
    "BDT 1,250"
  );
  same(
    "a missing name is গ্রাহক in Bangla",
    renderCampaignBody("প্রিয় {{name}},", { storeName: "Worzen" }),
    "প্রিয় গ্রাহক,"
  );
  same(
    "…and there in English",
    renderCampaignBody("Hi {{name}},", { storeName: "Worzen" }),
    "Hi there,"
  );

  const bangla = renderCampaignBody(DUE_REMINDER_MESSAGES.bn, {
    dueAmount: formatBanglaAmount(1_250_000, "BDT"),
    name: "Mohammad Rahim",
    storeName: "Worzen Fashion House"
  });

  same("a realistic Bangla reminder fits two segments", countSmsSegments(bangla).segments, 2);
}

{
  section("ready messages");
  check(
    "every ready message has its own id",
    new Set(READY_MESSAGES.map((message) => message.id)).size === READY_MESSAGES.length
  );

  for (const { id, text } of READY_MESSAGES) {
    const render = (body: string) =>
      countSmsSegments(
        renderCampaignBody(body, {
          couponCode: "SPECIAL20",
          name: "Mohammad Rahim",
          storeName: "Worzen Fashion House"
        })
      );

    check(
      `${id}: each language is written in its own script`,
      messageLanguage(text.bn) === "bn" && messageLanguage(text.en) === "en"
    );
    same(
      `${id}: both languages fill in the same things`,
      findCampaignPlaceholders(text.bn).sort(),
      findCampaignPlaceholders(text.en).sort()
    );
    check(
      `${id}: English fits one SMS and Bangla two`,
      render(text.en).segments === 1 && !render(text.en).unicode && render(text.bn).segments <= 2,
      `${render(text.en).segments} and ${render(text.bn).segments}`
    );
    check(
      `${id}: no figure is promised that the seller did not set`,
      !/[0-9০-৯%]/.test(text.bn + text.en)
    );
    check(
      `${id}: a discount always comes from an attached coupon`,
      /ছাড়|discount/.test(text.bn + text.en) === needsCoupon(text.bn)
    );
    check(
      `${id}: switching language swaps in its translation, and back`,
      messageInLanguage(text.en, "bn") === text.bn && messageInLanguage(text.bn, "en") === text.en
    );
  }

  check(
    "an unedited ready message can be replaced freely",
    !isOwnMessage(READY_MESSAGES[0]!.text.bn)
  );
  check("an edited one is the seller's own", isOwnMessage(READY_MESSAGES[0]!.text.bn + " আজই"));
  check("an empty box holds nothing to lose", !isOwnMessage("  "));
}

{
  section("the scheduler");
  check("a production server sends on its own", schedulerAllowed({ NODE_ENV: "production" }));
  check("a development one never does", !schedulerAllowed({ NODE_ENV: "development" }));
  check("nor one with no NODE_ENV", !schedulerAllowed({}));
  check(
    "nor a build",
    !schedulerAllowed({ NEXT_PHASE: "phase-production-build", NODE_ENV: "production" })
  );
  check(
    "CAMPAIGN_SCHEDULER=off switches it off",
    !schedulerAllowed({ CAMPAIGN_SCHEDULER: " Off ", NODE_ENV: "production" })
  );

  const now = at("2026-12-31T10:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

  same(
    "no warning while it ticks",
    schedulerWarning("campaign", { lastTickAt: ago(1), started: true }, now),
    null
  );
  same(
    "…nor in the seconds before its first tick",
    schedulerWarning("campaign", { lastTickAt: null, started: true }, now),
    null
  );
  same(
    "…nor when an outside timer drives it",
    schedulerWarning("automations", { lastTickAt: ago(1), started: false }, now),
    null
  );
  check(
    "a server where nothing sends says so",
    schedulerWarning("campaign", { lastTickAt: null, started: false }, now) !== null
  );
  check(
    "…and one whose timer stopped",
    schedulerWarning("automations", { lastTickAt: ago(11), started: true }, now) !== null
  );
  check(
    "a seller is never shown a server setting's name",
    (["automations", "campaign"] as const).every(
      (what) =>
        !/CRON_SECRET|deploy\//.test(
          schedulerWarning(what, { lastTickAt: null, started: false }, now) ?? ""
        )
    )
  );
}

{
  section("wiring");
  const delivery = read("apps/web/src/modules/campaigns/campaign-delivery.service.ts");
  const service = read("apps/web/src/modules/campaigns/automation.service.ts");
  const repository = read("apps/web/src/modules/campaigns/automation.repository.ts");
  const actions = read("apps/web/src/modules/campaigns/automation.actions.ts");
  const cron = read("apps/web/src/app/api/cron/campaigns/route.ts");
  const scheduler = read("apps/web/src/modules/campaigns/campaign-scheduler.ts");
  const instrumentation = read("apps/web/src/instrumentation.ts");
  const campaignActions = read("apps/web/src/modules/campaigns/campaign.actions.ts");
  const compiler = read("apps/web/src/modules/campaigns/audience.compiler.ts");
  const schema = read("packages/db/prisma/schema.prisma");
  const nav = read("apps/web/src/components/dashboard/dashboard-nav.tsx");
  const staff = read("scripts/verify-staff-permissions.mts");
  const features = read("apps/web/src/modules/billing/plan-features.ts");

  const skipAt = delivery.indexOf("dueCents < dueThreshold");
  const sendAt = delivery.indexOf("await sendSms(");

  check("the sender re-checks each due before it sends", skipAt > 0 && sendAt > skipAt);
  check("…from the same definition of owing", delivery.includes("outstandingSaleWhere(storeId)"));
  check(
    "the due rule compiles from that definition too",
    compiler.includes("outstandingSaleWhere(storeId)")
  );
  check(
    "the scheduler runs automations before campaigns, so a run sends on its own tick",
    scheduler.indexOf("runDueAutomations()") > 0 &&
      scheduler.indexOf("runDueAutomations()") < scheduler.indexOf("runDueCampaigns(")
  );

  check(
    "the server's own timer and the cron endpoint run the same tick",
    cron.includes("await runSchedulerTick()") && scheduler.includes("(await runSchedulerTick())")
  );
  check(
    "the cron endpoint checks its secret before it does anything",
    cron.indexOf("matchesSecret(readSecret(request), expected)") > 0 &&
      cron.indexOf("matchesSecret(readSecret(request), expected)") <
        cron.indexOf("await runSchedulerTick()")
  );
  check(
    "the timer is started only where it is allowed",
    instrumentation.indexOf("!schedulerAllowed(process.env)") > 0 &&
      instrumentation.indexOf("!schedulerAllowed(process.env)") <
        instrumentation.indexOf("startCampaignScheduler();")
  );
  check(
    "a campaign hours late is held before anything is started",
    delivery.indexOf("await holdLateCampaigns(now)") > 0 &&
      delivery.indexOf("await holdLateCampaigns(now)") <
        delivery.indexOf("await promoteDueCampaigns(now)")
  );
  check(
    "the sender writes the due in the message's language",
    delivery.includes("formatDueAmountFor(campaign.body,")
  );
  check(
    "a scheduled time is read on the store's clock, not the server's",
    campaignActions.includes("wallClockToInstant(wall, receiptTimeZone(store.timezone))") &&
      !campaignActions.includes("new Date(scheduledAt)")
  );

  for (const form of ["automation-form", "campaign-form", "template-form"]) {
    check(
      `the ${form} offers the language`,
      read(`apps/web/src/modules/campaigns/components/${form}.tsx`).includes(
        "<MessageLanguagePicker"
      )
    );
  }

  const sweep = service.slice(service.indexOf("export async function runDueAutomations"));

  check(
    "a run is claimed before it runs, so it can never send twice",
    sweep.indexOf("claimAutomationRun(") > 0 &&
      sweep.indexOf("claimAutomationRun(") < sweep.indexOf("runAutomationOnce(")
  );
  check(
    "a run hours late is skipped after it is claimed, not sent",
    sweep.indexOf("LATE_SEND_LIMIT_MS)") > sweep.indexOf("claimAutomationRun(") &&
      sweep.indexOf("LATE_SEND_LIMIT_MS)") < sweep.indexOf("runAutomationOnce(")
  );
  check("the claim is conditional on the run it read", /nextRunAt: dueAt/.test(repository));
  check(
    "the plan is re-read on every run",
    service.includes('hasPlanFeature(storeId, "sms_automation")')
  );
  check(
    "the SMS master switch is re-read on every run",
    service.includes("isStoreSmsEnabled(storeId)")
  );
  check(
    "a run checks the allowance before building a list",
    service.indexOf("checkCampaignAllowance(") < service.indexOf("createCampaignRecord({")
  );
  check(
    "the actions are an owner's or an admin's",
    actions.includes("requireStoreManager(") && !/\brequireStore\(/.test(actions)
  );
  check(
    "switching on is the delivery entitlement, drafting the workspace",
    actions.includes('input.enabled ? "sms_automation" : "campaigns"')
  );
  check(
    "switching off is never gated",
    /if \(enabled\) \{\s*await requirePlanFeature\(store\.id, "sms_automation"\);/.test(actions)
  );
  check("the table exists", /model SmsAutomation \{/.test(schema));
  check(
    "an automation is off until switched on",
    /enabled\s+Boolean\s+@default\(false\)/.test(
      schema.slice(schema.indexOf("model SmsAutomation {"))
    )
  );
  check("a run is a campaign that names its automation", /automationId\s+String\?/.test(schema));
  check(
    "the sidebar lists it",
    nav.includes('{ href: "/dashboard/marketing/automations", label: "SMS Automations" }')
  );
  check(
    "…for managers only",
    /MANAGER_ONLY_HREFS[\s\S]*"\/dashboard\/marketing\/automations"/.test(nav)
  );
  check(
    "…badged with the key that switches it on",
    nav.includes('"/dashboard/marketing/automations": "sms_automation"')
  );
  check(
    "the staff check classifies the actions as manager-only",
    staff.includes('"campaigns/automation.actions.ts": "manager"')
  );
  check(
    "SMS Automation is no longer marked as planned",
    /sms_automation: \{[\s\S]*?status: "available"/.test(features)
  );
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
