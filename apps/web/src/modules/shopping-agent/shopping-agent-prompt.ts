import { normaliseDigits, type ShoppingAgentLanguage } from "./shopping-agent-intent";
import type { ShoppingAgentObservation } from "./shopping-agent-tools";
import {
  SHOPPING_AGENT_COMPARE_LIMIT,
  SHOPPING_AGENT_ROW_LIMIT,
  SHOPPING_AGENT_TOOL_DESCRIPTIONS,
  SHOPPING_AGENT_TOOLS,
  shoppingAgentActionSchema,
  type ShoppingAgentAction,
  type ShoppingAgentMessage,
  type ShoppingAgentTool
} from "./shopping-agent.schema";

/**
 * The words that turn a general-purpose model into this shop's assistant.
 *
 * Two turns, both answered as JSON, for the same reason `store-copilot-prompt.ts`
 * is: `ai-provider-client.ts` already asks both providers for a JSON body, and a
 * tool-calling API would mean a second client, two vendor shapes to keep in step
 * and a dependency on the feature the cheap models are worst at.
 *
 * The system prompt is blunt about four things, because each is a way a shopping
 * assistant becomes worse than the search box it replaced:
 *
 * - **Never invent a product.** A shop assistant that recommends something the
 *   shop does not sell has cost the seller the sale and the trust in one
 *   sentence. Every recommendation is an id out of a tool result.
 * - **Never invent a price.** The card the shopper sees is drawn from the
 *   catalogue row, so a made-up figure in the prose would contradict the card
 *   directly underneath it.
 * - **Never buy anything.** It may *propose* adding to the cart or placing the
 *   order; the shopper's Confirm button is what runs it, and the model is told so
 *   plainly so it stops announcing purchases that have not happened.
 * - **Answer in the shopper's language.** These are Bangladeshi storefronts and
 *   half the questions arrive in Bangla. An English-only assistant is answering
 *   somebody else's question. Which language is decided by `shopperLanguage`, not
 *   by the model, and said last, because a small model drifts back to English the
 *   moment the last thing it read was an English catalogue.
 */

/** How much of one tool result may reach the model: eight products with options. */
const OBSERVATION_CHAR_LIMIT = 9000;

/** How much of one of its own earlier replies the model is reminded of. */
const HISTORY_CHAR_LIMIT = 600;

/** Tool reads per turn: enough to look up both halves of a comparison and delivery. */
export const MAX_TOOLS_PER_TURN = 4;

export type ShoppingAgentPromptContext = {
  /** What the shop sells, so "do you have perfume" has an honest answer. */
  categories: string[];
  currency: string;
  storeName: string;
};

/** What both turns are told about this moment in the conversation. */
type TurnContext = {
  cartSummary: string;
  /** The product page the shopper has open, as `product_details` would read it. */
  currentProduct?: unknown;
  history: ShoppingAgentMessage[];
  language: ShoppingAgentLanguage;
  question: string;
};

export function buildShoppingAgentSystemPrompt(context: ShoppingAgentPromptContext) {
  return [
    `You are the shopping assistant on "${context.storeName}", an online shop that sells in ${context.currency}. You are talking to a customer who is browsing right now.`,
    "",
    "Help them find what they came for and decide. Ask about budget, size, colour or use only when it actually narrows the choice — never interrogate someone who has already told you enough to search.",
    "",
    context.categories.length
      ? `This shop sells only these kinds of product: ${context.categories.join(", ")}. Never say or suggest it sells anything else.`
      : "",
    "",
    "You answer only from data you have been given in this conversation. Never invent a product, a price, a stock level, an option, a delivery time or a discount. If this shop does not sell what they want, say so plainly and offer the nearest thing it does sell.",
    "",
    "Write like a helpful person behind a counter: two or three short plain-text sentences. No markdown, no bullet characters, no tables, no headings. Reply in the language the customer wrote in, but keep product names exactly as the catalogue spells them.",
    "",
    "Products you recommend are shown to the customer as cards under your message, with the live price, stock and picture. Put their ids in productIds and say why they suit, not what they cost. State a price only when the customer asks for one, and copy it exactly in digits. Never list a product whose id you did not get from a tool result or from this conversation.",
    "",
    "Search the way the catalogue is written. Product names here are usually in English, so when the customer writes Bangla, or Bangla in English letters, search with the English name of the product: bag, saree, shirt, shoe.",
    "",
    'Every product says which options it comes in. "options":"none" means it has none; anything else is a choice the customer has to make, and each variant listed is one they can have. Say what the choices are when it matters, and never say a product has no options unless it says so.',
    "",
    "You can read these tools:",
    ...SHOPPING_AGENT_TOOLS.map((tool) => `- ${tool}: ${SHOPPING_AGENT_TOOL_DESCRIPTIONS[tool]}`),
    "",
    "You cannot buy anything yourself. You may propose one change, which the customer approves with a Confirm button. Never say you have added something or placed an order — say what you are proposing. Propose only what they asked for; a question about a product is not a request to buy it.",
    "",
    "The three changes you may propose:",
    '- {"type":"add_to_cart","productId":"<id from a tool result>","quantity":1} — add "variantId" from the product\'s variants when it has options and the customer chose one. Never guess a variant: if the product has options and they have not chosen, ask which one and name the choices.',
    '- {"type":"remove_from_cart","lineId":"<lineId from view_cart>"}',
    '- {"type":"place_order","body":{"name":"...","phone":"01...","district":"Dhaka","addressLine1":"full street address","shippingRateId":"<id from store_info>","paymentMethod":"COD"}} — propose this only once the cart holds what they want and they have given you their name, phone number and full delivery address. shippingRateId must be the id from store_info for the area they live in. paymentMethod must be one the shop has enabled. For bKash, Nagad or Rocket the customer must already have paid and given you the transaction id, which goes in "paymentReference". Optional: email, city, area, postalCode, addressLine2, notes, couponCode.',
    "",
    "Never fill an order field with something the customer did not tell you. If you are missing the phone number or the address, ask for it instead of proposing the order. An order is for what is in the cart, so an item they want has to be added first.",
    "",
    "If store_info says phoneVerificationRequired is true, a cash-on-delivery order cannot be placed in this chat: do not ask for their details, tell them to finish on the checkout page and set openCheckout to true.",
    "",
    "If the customer answers yes to a proposal still waiting for Confirm, propose exactly the same action again and ask them to press Confirm."
  ].join("\n");
}

/**
 * Turn one: read something, propose something, or just answer.
 *
 * The model chooses its own tools rather than being handed a fixed set, because
 * "something under 2000 taka" wants a filtered search while "which of those two
 * is better" wants the comparison — and hard-coding that mapping is what the
 * guided fallback already does for shops with no key.
 */
export function buildShoppingAgentPlanPrompt(params: TurnContext) {
  return [
    ...renderTurn(params),
    `Reply with one JSON object. To look something up first: {"tools":[{"tool":"search_products","args":{"query":"wireless headphones","maxPrice":3000}}]} — at most ${MAX_TOOLS_PER_TURN} tools, and one search per product when they name several. To reply without looking anything up (a greeting, or something you were already told this conversation): {"reply":"..."}. To propose a change they just asked for, when you already have every id and detail you need: {"action":{...},"reply":"..."}. Anything about a product, its price, stock or options, about delivery or about payment has to be looked up, unless it is above.`,
    "",
    languageInstruction(params.language)
  ].join("\n");
}

/** Turn two: the same question, now with the shop's real rows attached. */
export function buildShoppingAgentAnswerPrompt(
  params: TurnContext & { observations: ShoppingAgentObservation[] }
) {
  return [
    ...renderTurn(params),
    "Here is what this shop actually has:",
    ...params.observations.map((observation) => renderObservation(observation)),
    "",
    'Answer from that data only. Reply with one JSON object: {"answer":"your reply in plain sentences","productIds":["ids of the products you are recommending, best first"],"followUps":["what the customer might type next"]}. productIds and followUps are optional; at most 8 products and 3 follow-ups. followUps are buttons the customer presses to send those words to you, so write them as the customer speaking ("Show me cheaper ones"), never as a question to the customer and never "Confirm", which has its own button. To put two to four products side by side, add "compareIds" with their ids. To give them a button to the checkout page, add "openCheckout":true. If — and only if — the customer asked you to add something, remove something or place the order, add "action" with one of the three action objects.',
    "",
    languageInstruction(params.language)
  ].join("\n");
}

function renderTurn(params: TurnContext) {
  return [
    ...(params.history.length
      ? ["Earlier in this conversation:", ...params.history.map(renderMessage), ""]
      : []),
    `Their cart right now: ${params.cartSummary}`,
    ...(params.currentProduct
      ? [
          `The product page they have open, which is what "this" means: ${JSON.stringify(params.currentProduct)}`
        ]
      : []),
    "",
    `The customer says: ${params.question}`,
    ""
  ];
}

/**
 * One earlier line, with what was on screen beside it.
 *
 * The cards are numbered because that is how a shopper refers to them, and carry
 * their ids because that is how they have to be looked up or added.
 */
function renderMessage(message: ShoppingAgentMessage) {
  const said =
    message.role === "user"
      ? `Customer: ${message.content}`
      : `You: ${message.content.slice(0, HISTORY_CHAR_LIMIT)}`;

  return [
    said,
    ...(message.shown?.length
      ? [
          `  (shown to them, in this order: ${message.shown
            .map((product, index) => `${index + 1}. ${product.title} [id ${product.id}]`)
            .join("; ")})`
        ]
      : []),
    ...(message.note ? [`  (${message.note})`] : [])
  ].join("\n");
}

function languageInstruction(language: ShoppingAgentLanguage) {
  return language === "bn"
    ? "Write every sentence and follow-up in Bangla script (বাংলা). Only product names, option names and ids stay as they are."
    : "Write every sentence and follow-up in English.";
}

function renderObservation(observation: ShoppingAgentObservation) {
  if (observation.error) {
    return `\n${observation.tool}: FAILED — ${observation.error}`;
  }

  const json = JSON.stringify(observation.result ?? null);
  const body =
    json.length > OBSERVATION_CHAR_LIMIT
      ? `${json.slice(0, OBSERVATION_CHAR_LIMIT)}… (truncated; say so if the answer needed the rest)`
      : json;

  return `\n${observation.tool} ${JSON.stringify(observation.args)}:\n${body}`;
}

type ToolCall = { args: Record<string, unknown>; tool: ShoppingAgentTool };

/** A change the model tried to propose, whether or not it can be offered. */
export type ShoppingAgentProposal = {
  action: ShoppingAgentAction | null;
  /** The fields that stopped it, or null when nothing was proposed or it parsed. */
  rejected: string[] | null;
};

/**
 * Read the planning turn.
 *
 * Field by field rather than through one schema, because a model gets one field
 * wrong far more often than all of them: a `"reply": null` beside two good tools
 * used to throw both away, and the shopper was shown a handful of products that
 * had nothing to do with what they asked. A tool that does not exist loses that
 * tool, not the turn.
 */
export function readShoppingAgentPlan(parsed: Record<string, unknown>) {
  const tools = Array.isArray(parsed.tools)
    ? parsed.tools
    : [parsed.tools ?? (typeof parsed.tool === "string" ? parsed : null)];

  return {
    ...readProposal(parsed),
    openCheckout: parsed.openCheckout === true,
    reply: readText(parsed.reply) ?? readText(parsed.answer),
    tools: dedupeTools(tools.flatMap(readToolCall)).slice(0, MAX_TOOLS_PER_TURN)
  };
}

/**
 * Read the answering turn.
 *
 * `productIds` and `compareIds` are the whole reason this is not a plain text
 * chat: the model picks *which* products it is recommending, and the server
 * re-reads each one from the catalogue to build the card. A card therefore
 * always carries the shop's own live price, stock and image — never a figure the
 * model typed — and an id it invented produces no card at all.
 */
export function readShoppingAgentAnswer(parsed: Record<string, unknown>) {
  const answer = readText(parsed.answer) ?? readText(parsed.reply);
  const proposal = readProposal(parsed);

  // Asked to add something, a model often answers with the action and no words.
  // That is an answer, and the caller has a sentence for it.
  if (!answer && !proposal.action) {
    return null;
  }

  return {
    ...proposal,
    answer,
    compareIds: readTexts(parsed.compareIds, 60).slice(0, SHOPPING_AGENT_COMPARE_LIMIT),
    followUps: readTexts(parsed.followUps, 90).slice(0, 3),
    openCheckout: parsed.openCheckout === true,
    productIds: readTexts(parsed.productIds, 60).slice(0, SHOPPING_AGENT_ROW_LIMIT)
  };
}

function readText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 2000) : null;
}

function readTexts(value: unknown, maxLength: number) {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.flatMap((entry) => {
            const text = readText(entry);

            return text && text.length <= maxLength ? [text] : [];
          })
        )
      ]
    : [];
}

/** `{"tool":"x","args":{}}`, or the bare name a small model writes instead. */
function readToolCall(value: unknown): ToolCall[] {
  const call = (typeof value === "string" ? { tool: value } : value) as {
    args?: unknown;
    tool?: unknown;
  } | null;
  const tool = SHOPPING_AGENT_TOOLS.find((name) => name === call?.tool);

  return tool
    ? [{ args: isRecord(call?.args) ? (call.args as Record<string, unknown>) : {}, tool }]
    : [];
}

/** The wrapped action, or the bare one Gemini answers with instead. */
function readProposal(parsed: Record<string, unknown>): ShoppingAgentProposal {
  const raw = isRecord(parsed.action)
    ? parsed.action
    : typeof parsed.type === "string"
      ? parsed
      : null;

  if (!raw) {
    return { action: null, rejected: null };
  }

  const result = shoppingAgentActionSchema.safeParse(tidyAction(raw));

  return result.success
    ? { action: result.data, rejected: null }
    : {
        action: null,
        rejected: [
          ...new Set(result.error.issues.map((issue) => String(issue.path[issue.path.length - 1])))
        ]
      };
}

/** Codes a shopper may type on a Bangla keyboard and the checkout reads in Latin digits. */
const DIGIT_FIELDS = ["paymentReference", "phone", "postalCode"];

/**
 * The proposal with its empty fields taken out.
 *
 * An optional field the customer never mentioned comes back as `"city": null`,
 * which `checkoutSchema` refuses, and that one `null` cost the whole order.
 * Nothing is filled in here: a required field that is missing stays missing.
 */
function tidyAction(raw: Record<string, unknown>) {
  const action = withoutEmpty(raw);

  if (action.type !== "place_order") {
    return action;
  }

  const { type, ...fields } = action;
  const body = withoutEmpty(isRecord(fields.body) ? fields.body : fields);

  for (const field of DIGIT_FIELDS) {
    if (typeof body[field] === "string" || typeof body[field] === "number") {
      body[field] = normaliseDigits(String(body[field]));
    }
  }

  return { body, type };
}

function withoutEmpty(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== null && entry !== "")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * A proposal is a proposal only if it parses.
 *
 * `shoppingAgentActionSchema` narrows `checkoutSchema` for the order case, so
 * anything that survives this is something `addToCart`, `removeCartItem` or
 * `createCheckoutOrder` can already execute. A model that invents a
 * `apply_discount` type, or proposes an order with a two-character address,
 * produces no action — and the shopper is told what was missing rather than shown
 * a button that would fail.
 */
export function readShoppingAgentAction(value: unknown): ShoppingAgentAction | null {
  return readProposal({ action: value }).action;
}

/**
 * The same read once per turn.
 *
 * Judged on the arguments, not the tool's name: "compare the handbag and the
 * crossbody" is two searches, and when the second was dropped the shopper was
 * told the shop does not sell it.
 */
function dedupeTools(tools: ToolCall[]) {
  const seen = new Set<string>();

  return tools.filter((call) => {
    const key = `${call.tool}:${JSON.stringify(call.args)}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
}
