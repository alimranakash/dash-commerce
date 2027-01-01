import { createCouponSchema } from "../coupons/coupon.schema";
import {
  STORE_COPILOT_ACTION_LABELS,
  STORE_COPILOT_TOOL_DESCRIPTIONS,
  STORE_COPILOT_TOOLS,
  storeCopilotActionSchema,
  type StoreCopilotAction,
  type StoreCopilotMessage,
  type StoreCopilotTool
} from "./store-copilot.schema";
import { isBanglaQuestion } from "./store-copilot-intent";
import type { StoreCopilotObservation } from "./store-copilot-tools";

/**
 * The words that turn a general-purpose model into this store's manager.
 *
 * Two turns, both answered as JSON, because that is what
 * `ai-provider-client.ts` asks both providers for — Gemini with
 * `responseMimeType: application/json` and OpenAI with
 * `response_format: json_object`. A tool-calling API would be the other way to
 * do this and would mean a second client, two vendor-specific shapes to keep in
 * step, and a dependency on a feature the cheaper models are worst at. One JSON
 * object per turn works on every model either provider offers.
 *
 * The system prompt is deliberately blunt about three things, because each one
 * is a way an assistant like this becomes worse than useless:
 *
 * - **Never invent a number.** An assistant that guesses last month's revenue is
 *   more dangerous than one that says it could not read it.
 * - **Never execute.** It may *propose* a change; the merchant's Confirm button
 *   is what runs it, and the model is told so plainly so it stops promising to
 *   have done things.
 * - **Answer in the merchant's language.** The suggested prompts on this page
 *   are Bangla, the storefronts are Bangladeshi, and an English-only assistant
 *   would be answering a different question than the one asked.
 */

/** How much of one tool result may reach the model. Reports are the big ones. */
const OBSERVATION_CHAR_LIMIT = 12000;

/** Keys no question is about. Twenty products spent most of the limit on image addresses. */
const OBSERVATION_NOISE = new Set(["images", "nextCursor", "slug", "storeId"]);

/** The longest reply and the longest follow-up chip the chat shows. */
const REPLY_CHAR_LIMIT = 4000;
const FOLLOW_UP_CHAR_LIMIT = 120;
const MAX_FOLLOW_UPS = 4;
const MAX_TOOLS = 4;

export type StoreCopilotPromptContext = {
  currency: string;
  storeName: string;
  /** `YYYY-MM-DD` in the store's own timezone, so "expiring in a week" lands right. */
  today: string;
  timezone: string;
};

export function buildStoreCopilotSystemPrompt(context: StoreCopilotPromptContext) {
  return [
    `You are the AI Store Copilot for "${context.storeName}", an online store selling in ${context.currency}.`,
    `Today is ${weekdayOf(context.today)}, ${context.today}, in the store's timezone (${context.timezone}). A week starts on Saturday. Every time in the data is already in that timezone.`,
    "",
    "You help the merchant understand and run their own store. You answer only from data you have been given in this conversation. If a number is not in the data, say you could not read it — never estimate, never carry a figure over from a previous answer, and never invent an order, product, customer or total.",
    "",
    "Write like a capable shop manager, not a report generator: a few short plain-text sentences that answer the question directly. Copy every figure exactly as the data has it, and leave out figures nobody asked about. No markdown, no tables, no bullet characters, no headings. Always give money with its currency. Reply in the same language the merchant wrote in — if they write Bangla, answer in Bangla.",
    "",
    "You can read these tools:",
    ...STORE_COPILOT_TOOLS.map((tool) => `- ${tool}: ${STORE_COPILOT_TOOL_DESCRIPTIONS[tool]}`),
    "",
    "You cannot change anything yourself. You may only propose one change, which the merchant then approves with a Confirm button. Never say you have created, updated or changed something — say what you are proposing. Propose a change only when the merchant clearly asked for one; a question is not a request to act. Never add a limit, an end date or a minimum the merchant did not ask for. A note in [square brackets] in the conversation is the dashboard recording what became of a proposal; never write one yourself.",
    "",
    "The three changes you may propose:",
    '- {"type":"create_coupon","body":{"code":"EID10","name":"Eid discount","discountType":"PERCENTAGE","discountValue":"10"}} — discountType is "PERCENTAGE", "FIXED_CART" or "FREE_SHIPPING". discountValue is a number as a string, at most 2 decimals, and 0-100 for a percentage. code is letters, digits, dashes and underscores. name is required. Only if the merchant asked for it, add expiresAt or startsAt (YYYY-MM-DD), usageLimitTotal, usageLimitPerCustomer, minSubtotal or, for a percentage, maxDiscountAmount.',
    '- {"type":"update_product","productId":"<id from list_products>","body":{"price":"1200","stockQuantity":40,"status":"ACTIVE"}} — only include the fields being changed. Allowed: title, description, shortDescription, price, compareAtPrice, stockQuantity, status ("ACTIVE"/"DRAFT"/"ARCHIVED"), visibility ("PUBLIC"/"HIDDEN"), seoTitle, metaDescription, keywords, features, socialCaption. The price and stock of a product that has options cannot be changed here.',
    '- {"type":"update_order_status","orderId":"<id from list_orders>","status":"PROCESSING"} — status is "PROCESSING", "COMPLETED" or "CANCELLED".',
    "",
    "Use a real id from a tool result for productId and orderId. If you do not have the id yet, read the list first instead of guessing one."
  ].join("\n");
}

/**
 * Turn one: read something, propose something, or just answer.
 *
 * The model is asked for the tools *it* thinks it needs rather than being handed
 * a fixed set, because the same question ("how are we doing?") deserves the
 * overview while "who bought the most this year" deserves the customers report,
 * and hard-coding that mapping is what the deterministic briefing already does
 * for stores with no key.
 */
export function buildStoreCopilotPlanPrompt(params: {
  history: StoreCopilotMessage[];
  question: string;
}) {
  return [
    params.history.length
      ? `Earlier in this conversation:\n${params.history
          .map((message) => `${message.role === "user" ? "Merchant" : "You"}: ${message.content}`)
          .join("\n")}\n`
      : "",
    `The merchant asks: ${params.question}`,
    "",
    'Reply with one JSON object. To read data first: {"tools":[{"tool":"store_overview","args":{}}]} — at most 4 tools, and prefer store_overview when the question is general. To answer without reading anything (a greeting, or a question that is not about this store): {"reply":"..."}. Any question with a number in its answer needs a tool, even if you answered it before. To propose a change the merchant just asked for, when you already have the ids you need: {"action":{"type":"...",...},"reply":"one sentence saying what you are proposing"}.'
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Turn two: the same question, now with the store's real rows attached.
 *
 * The observations are handed over as the JSON the services returned, not as
 * prose. Summarising them here would mean this file deciding which fields
 * matter, and it is the model's job to pick out the two numbers that answer the
 * question from the twenty it was given.
 */
export function buildStoreCopilotAnswerPrompt(params: {
  history: StoreCopilotMessage[];
  observations: StoreCopilotObservation[];
  question: string;
  timezone?: string | undefined;
}) {
  return [
    params.history.length
      ? `Earlier in this conversation:\n${params.history
          .map((message) => `${message.role === "user" ? "Merchant" : "You"}: ${message.content}`)
          .join("\n")}\n`
      : "",
    `The merchant asks: ${params.question}`,
    "",
    "Here is the live data from their store:",
    ...params.observations.map((observation) => renderObservation(observation, params.timezone)),
    "",
    // Said again beside the data: a Bangla product title in it was enough to
    // turn an English question's answer Bangla.
    isBanglaQuestion(params.question)
      ? "Write the answer and the follow-ups in Bangla, in Bengali script."
      : "Write the answer and the follow-ups in English, leaving names exactly as the data has them, even when those names are Bangla.",
    'Answer from that data only. Reply with one JSON object: {"answer":"your reply in plain sentences","followUps":["a short next question","another"]}. followUps is optional: at most 3 short questions the merchant might ask you next, in their words and not yours, such as "How many orders are pending?", never "Would you like to see them?". If — and only if — the merchant asked you to make a change, add "action" with one of the three action objects. If the data does not hold the product or order they named, say so instead.'
  ]
    .filter(Boolean)
    .join("\n");
}

function renderObservation(observation: StoreCopilotObservation, timezone = "Asia/Dhaka") {
  if (observation.error) {
    return `\n${observation.tool}: FAILED — ${observation.error}`;
  }

  const json = JSON.stringify(observation.result ?? null, (key, value: unknown) => {
    if (OBSERVATION_NOISE.has(key)) {
      return undefined;
    }

    // The services hand over UTC, where an order placed at 2am in Dhaka is
    // still yesterday's.
    return key.endsWith("At") && typeof value === "string" ? localTime(value, timezone) : value;
  });
  const body =
    json.length > OBSERVATION_CHAR_LIMIT
      ? `${json.slice(0, OBSERVATION_CHAR_LIMIT)}… (truncated; say so if the answer needed the rest)`
      : json;

  return `\n${observation.tool} ${JSON.stringify(observation.args)}:\n${body}`;
}

/**
 * Figures in an answer that were in nothing the model was given.
 *
 * A model told never to invent a number still does: with last month's sales in
 * front of it, one reported BDT 12,600 that appears nowhere. A sum it worked
 * out is caught as well, and is worth the same second look. Small numbers are
 * left alone, being counts of things it was shown.
 */
export function findUnsupportedFigures(answer: string, given: unknown[]) {
  const known = new Set(
    given.flatMap((part) => readFigures(typeof part === "string" ? part : JSON.stringify(part)))
  );

  return [...new Set(readFigures(answer))].filter((figure) => figure > 100 && !known.has(figure));
}

function readFigures(text = "") {
  return (
    text
      .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
      .match(/\d[\d,]*(?:\.\d+)?/g)
      ?.map((figure) => Number(figure.replace(/,/g, ""))) ?? []
  );
}

/** `2026-12-31T20:05:00.000Z` as the shop's own clock read it: `2027-01-01 02:05`. */
function localTime(value: string, timezone: string) {
  const moment = new Date(value);

  if (Number.isNaN(moment.getTime())) {
    return value;
  }

  try {
    return new Intl.DateTimeFormat("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: timezone
    }).format(moment);
  } catch {
    return value;
  }
}

function weekdayOf(day: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(
    new Date(`${day}T00:00:00Z`)
  );
}

export type StoreCopilotToolCall = { args: unknown; tool: StoreCopilotTool };

/**
 * Read the planning turn.
 *
 * Field by field rather than through one schema, because a model gets one
 * field wrong far more often than all of them: a `"reply": null` beside two
 * good tools must cost nothing, and a tool that does not exist loses that tool,
 * not the turn. Gemini also answers with the bare action, or the bare tool
 * call, instead of wrapping it, so both are read as what they plainly are.
 * What cannot be salvaged is an empty plan, and the caller reads the overview.
 */
export function readStoreCopilotPlan(parsed: Record<string, unknown>) {
  const rawTools = Array.isArray(parsed.tools)
    ? parsed.tools
    : [parsed.tools ?? (typeof parsed.tool === "string" ? parsed : null)];
  const proposal = readProposal(parsed);

  return {
    action: proposal.action,
    actionRejected: proposal.rejected,
    reply: readText(parsed.reply),
    tools: dedupeTools(rawTools.flatMap(readToolCall)).slice(0, MAX_TOOLS)
  };
}

export function readStoreCopilotAnswer(parsed: Record<string, unknown>) {
  const answer = readText(parsed.answer) ?? readText(parsed.reply);

  if (!answer) {
    return null;
  }

  const proposal = readProposal(parsed);

  return {
    action: proposal.action,
    actionRejected: proposal.rejected,
    answer,
    followUps: Array.isArray(parsed.followUps)
      ? [...new Set(parsed.followUps.map(readText))]
          .filter((entry): entry is string => entry !== null && entry.length <= FOLLOW_UP_CHAR_LIMIT)
          .slice(0, MAX_FOLLOW_UPS)
      : []
  };
}

function readText(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, REPLY_CHAR_LIMIT) || null : null;
}

/**
 * `rejected` is a proposal that was made and could not be used. The sentence
 * beside it usually says "confirm below", so the merchant has to be told why
 * there is nothing to confirm.
 */
function readProposal(parsed: Record<string, unknown>) {
  const bare = typeof parsed.type === "string" && parsed.type in STORE_COPILOT_ACTION_LABELS;
  const raw = parsed.action ?? (bare ? parsed : null);
  const action = readStoreCopilotAction(raw);
  const proposed = Boolean(raw) && typeof raw === "object" && Object.keys(raw as object).length > 0;

  return { action, rejected: proposed && !action };
}

/**
 * A proposal is a proposal only if it parses.
 *
 * `storeCopilotActionSchema` is built from the AI API's own body schemas, and a
 * coupon is held to `createCouponSchema` as well, which is where a 150%
 * discount or an end date before its start is refused. So anything that
 * survives this is something `createAiCoupon`, `updateAiProduct` or
 * `setAiOrderStatus` can execute, and nothing else ever reaches a Confirm
 * button.
 */
export function readStoreCopilotAction(value: unknown): StoreCopilotAction | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const parsed = storeCopilotActionSchema.safeParse(tidyAction(value as Record<string, unknown>));

  if (!parsed.success) {
    return null;
  }

  return parsed.data.type === "create_coupon" &&
    !createCouponSchema.safeParse(parsed.data.body).success
    ? null
    : parsed.data;
}

/** The fields of a product a null may clear. On any other it means "not changing this". */
const CLEARABLE_FIELDS = new Set([
  "compareAtPrice",
  "description",
  "features",
  "keywords",
  "metaDescription",
  "seoTitle",
  "shortDescription",
  "socialCaption"
]);

const MONEY_FIELDS = new Set([
  "compareAtPrice",
  "discountValue",
  "maxDiscountAmount",
  "maxSubtotal",
  "minSubtotal",
  "price"
]);

/**
 * The same proposal without the ways a model spells it that the schemas would
 * refuse: a null for an optional field, "৳1,200" or "10%" for an amount, a list
 * where the store keeps text, a space in a code. Nothing here changes a value.
 */
function tidyAction(action: Record<string, unknown>) {
  const { body } = action;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return action;
  }

  const tidied: Record<string, unknown> = {};
  const isPercentage = ((body as Record<string, unknown>).discountType ?? "PERCENTAGE") === "PERCENTAGE";

  for (const [field, value] of Object.entries(body)) {
    if (
      value === undefined ||
      (value === null && !(action.type === "update_product" && CLEARABLE_FIELDS.has(field)))
    ) {
      continue;
    }

    if (MONEY_FIELDS.has(field) && typeof value === "string") {
      const amount = value.replace(/[,\s৳]|BDT|Tk\.?/gi, "");

      // "10%" off a fixed-amount coupon is a contradiction, not a spelling.
      tidied[field] = isPercentage ? amount.replace(/%$/, "") : amount;
    } else if (field === "code" && typeof value === "string") {
      tidied[field] = value.replace(/\s+/g, "").toUpperCase();
    } else if (Array.isArray(value)) {
      tidied[field] = value.map(String).join(field === "features" ? "\n" : ", ");
    } else {
      tidied[field] = value;
    }
  }

  if (action.type === "create_coupon" && tidied.discountType === "FREE_SHIPPING") {
    tidied.discountValue ??= "0";
  }

  return { ...action, body: tidied };
}

function readToolCall(value: unknown): StoreCopilotToolCall[] {
  const call =
    typeof value === "string"
      ? { args: {}, tool: value }
      : ((value ?? {}) as { args?: unknown; tool?: unknown });

  return (STORE_COPILOT_TOOLS as readonly unknown[]).includes(call.tool)
    ? [{ args: call.args ?? {}, tool: call.tool as StoreCopilotTool }]
    : [];
}

/**
 * One read per question. The same tool with other arguments is another
 * question: two months' sales are how a comparison is made.
 */
function dedupeTools(tools: StoreCopilotToolCall[]) {
  const seen = new Set<string>();

  return tools.filter((call) => {
    const key = `${call.tool} ${JSON.stringify(call.args)}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
}
