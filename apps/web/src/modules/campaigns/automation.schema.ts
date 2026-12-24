import { z } from "zod";
import { audienceRulesSchema, type AudienceRules } from "./audience.schema";
import { campaignDueThresholdCents } from "./campaign-due";
import { parseWallClock, type AutomationFrequency } from "./automation.schedule";

export const AUTOMATION_FREQUENCIES = [
  "EVERY_3_DAYS",
  "WEEKLY",
  "MONTHLY"
] as const satisfies readonly AutomationFrequency[];

const optionalId = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value) => value?.trim() || undefined)
  .optional();

/**
 * An SMS automation as the seller writes it. The audience follows the campaign
 * form's shape — a saved audience *or* rules of its own — and `startsAt` is the
 * wall-clock time the seller typed, read in the store's timezone by the service.
 */
export const automationSchema = z.object({
  audienceId: optionalId,
  body: z.string().trim().min(1, "Write the message you want to send.").max(1000),
  couponId: optionalId,
  enabled: z.boolean(),
  frequency: z.enum(AUTOMATION_FREQUENCIES),
  name: z.string().trim().min(2, "Automation name is required.").max(140),
  rules: audienceRulesSchema.optional(),
  startsAt: z
    .string()
    .trim()
    .refine(
      (value) => parseWallClock(value) !== null,
      "Pick the date and time of the first message."
    )
});

export type AutomationFormInput = z.input<typeof automationSchema>;
export type AutomationInput = z.infer<typeof automationSchema>;

/**
 * The one-click starting point the feature exists for: everyone who still
 * owes, every three days, until they pay. English on purpose — a Bangla
 * message costs more than twice as much per customer (see `countSmsSegments`),
 * and the seller can rewrite it before switching it on.
 */
export const DUE_REMINDER_PRESET = {
  body: "Dear {{name}}, you have a due of {{due_amount}} at {{store_name}}. Please pay it at your earliest convenience. Thank you.",
  frequency: "EVERY_3_DAYS",
  name: "Due reminder",
  rules: [{ minDue: 0, type: "has_due" }]
} as const satisfies {
  body: string;
  frequency: AutomationFrequency;
  name: string;
  rules: AudienceRules;
};

/**
 * Who a run goes to, or null when it must not go to anyone.
 *
 * A saved audience is followed while it exists. Without one, the automation's
 * own rules apply. With neither — the saved audience was deleted, which sets
 * `audienceId` to null — the answer is null rather than "all customers": a
 * due reminder whose segment disappeared must stop, not start texting every
 * customer the shop has. Stored JSON that no longer parses fails the same way.
 */
export function resolveAutomationRules(automation: {
  audience: { rules: unknown } | null;
  rules: unknown;
}): AudienceRules | null {
  const source = automation.audience ? automation.audience.rules : automation.rules;

  if (source === null || source === undefined) {
    return null;
  }

  const parsed = audienceRulesSchema.safeParse(source);

  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

/**
 * The rules a run actually materialises. A message that quotes `{{due_amount}}`
 * only ever goes to people who owe — the sender would skip everyone else
 * anyway — so the run asks for them up front, which keeps the recipient list,
 * the reach and the SMS cost estimate about the people who will be texted.
 */
export function automationRunRules(rules: AudienceRules, body: string): AudienceRules {
  const needsDue = campaignDueThresholdCents(body, rules) !== null;
  const hasDueRule = rules.some((rule) => rule.type === "has_due");

  if (!needsDue || hasDueRule) {
    return rules;
  }

  const narrowed = rules.filter((rule) => rule.type !== "all");

  return [...narrowed, { minDue: 0, type: "has_due" }];
}
