import { z } from "zod";
import {
  customReportRange,
  parseReportDay,
  reportRangeFor,
  shiftReportDay,
  shiftReportRange
} from "../sales/sale-daily-report";
import {
  aiCouponCreateBodySchema,
  aiInventoryFilterSchema,
  aiOrderStatusSchema,
  aiOrderStatusUpdateSchema,
  aiProductStatusSchema,
  aiProductUpdateBodySchema,
  aiReportKeySchema,
  aiReportRangeSchema
} from "../ai/ai.schema";

/**
 * The AI Store Copilot's contract.
 *
 * Everything the assistant may *read* is a tool in the table below, and
 * everything it may *change* is a member of `storeCopilotActionSchema`. There is
 * no third path: the service dispatches on these enums, so a capability the
 * model invents resolves to nothing rather than to a query.
 *
 * Both halves are built out of `ai/ai.schema.ts` rather than beside it. The
 * external AI API already decided which columns an assistant may see, which
 * discount types exist and which order statuses a machine may set; re-declaring
 * any of that here would create a second answer that could drift from the first.
 * Reusing the same schemas also means a proposal that parses here is one
 * `createAiCoupon`, `updateAiProduct` and `setAiOrderStatus` can already execute.
 */

/* -------------------------------------------------------------------------- */
/*                                    Tools                                    */
/* -------------------------------------------------------------------------- */

export const STORE_COPILOT_TOOLS = [
  "list_customers",
  "list_inventory",
  "list_orders",
  "list_products",
  "sales_report",
  "sales_summary",
  "store_overview"
] as const;

export type StoreCopilotTool = (typeof STORE_COPILOT_TOOLS)[number];

export const storeCopilotToolSchema = z.enum(STORE_COPILOT_TOOLS);

/**
 * The ceiling on rows one tool may put in front of the model.
 *
 * Far below the API's own `AI_PAGE_LIMIT_MAX` of 100 on purpose: this page is
 * answered inside a chat turn, and a hundred orders is both a slow request and a
 * context window spent on rows nobody asked about. A merchant who wants the
 * whole list has the orders page for that.
 */
export const STORE_COPILOT_ROW_LIMIT = 20;
export const STORE_COPILOT_ROW_DEFAULT = 10;

const rowLimitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(STORE_COPILOT_ROW_LIMIT)
  .default(STORE_COPILOT_ROW_DEFAULT);

const searchSchema = z.string().trim().min(1).max(120).optional();

/** A real calendar day: `2026-02-30` is a day the model made up. */
const daySchema = z
  .string()
  .refine((value) => parseReportDay(value) !== null)
  .optional();

/**
 * The spans a merchant names in words. The server turns each into days, because
 * a small model cannot: asked in Bangla for last month it once sent seven years.
 */
export const SALES_PERIODS = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
  "last_year",
  "last_7_days",
  "last_30_days"
] as const;

export type SalesPeriod = (typeof SALES_PERIODS)[number];

/** The days to read: the named period, else the days given, else today. */
export function resolveSalesDays(
  args: { from?: string | undefined; period?: SalesPeriod | undefined; to?: string | undefined },
  today: string
): { from: string; to: string } {
  if (!args.period) {
    const first = args.from ?? args.to ?? today;

    return dayRange(customReportRange(first, args.to ?? (first > today ? first : today)));
  }

  if (args.period === "last_7_days" || args.period === "last_30_days") {
    return { from: shiftReportDay(today, args.period === "last_7_days" ? -6 : -29), to: today };
  }

  const previous = args.period === "yesterday" || args.period.startsWith("last_");
  const unit =
    args.period === "today" || args.period === "yesterday"
      ? "day"
      : (args.period.split("_")[1] as "month" | "week" | "year");
  const current = reportRangeFor(unit, today);

  return dayRange(previous ? shiftReportRange(current, -1) : current);
}

function dayRange({ from, to }: { from: string; to: string }) {
  return { from, to };
}

/**
 * One args schema per tool, and every field optional or defaulted.
 *
 * A model that names a tool but garbles its arguments should still get the
 * obvious answer — "show me low stock" without a filter is still low stock — so
 * the defaults below are the reading a merchant would expect rather than the
 * widest one.
 */
export const storeCopilotToolArgSchemas = {
  list_customers: z.object({
    limit: rowLimitSchema,
    search: searchSchema
  }),
  list_inventory: z.object({
    filter: aiInventoryFilterSchema.default("low"),
    limit: rowLimitSchema
  }),
  list_orders: z.object({
    limit: rowLimitSchema,
    search: searchSchema,
    status: aiOrderStatusSchema.optional()
  }),
  list_products: z.object({
    limit: rowLimitSchema,
    search: searchSchema,
    status: aiProductStatusSchema.optional()
  }),
  sales_report: z.object({
    key: aiReportKeySchema.default("overview"),
    range: aiReportRangeSchema.default("30d")
  }),
  sales_summary: z.object({
    from: daySchema,
    period: z.enum(SALES_PERIODS).optional(),
    to: daySchema
  }),
  store_overview: z.object({})
} as const;

export type StoreCopilotToolArgs = {
  [Tool in StoreCopilotTool]: z.infer<(typeof storeCopilotToolArgSchemas)[Tool]>;
};

/**
 * A tool's arguments with whatever was wrong left out.
 *
 * A field that does not parse is dropped and the schema's default takes its
 * place, so "orders, limit 50" is still orders. A limit is brought into range
 * instead, since the model asked for more rows rather than for the default.
 */
export function readStoreCopilotToolArgs(
  tool: StoreCopilotTool,
  raw: unknown
): Record<string, unknown> {
  const schema = storeCopilotToolArgSchemas[tool];
  const args: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
  const limit = Number(args.limit);

  if (Number.isFinite(limit) && limit >= 1) {
    args.limit = Math.min(STORE_COPILOT_ROW_LIMIT, Math.floor(limit));
  }

  const parsed = schema.safeParse(args);

  if (parsed.success) {
    return parsed.data;
  }

  for (const issue of parsed.error.issues) {
    delete args[String(issue.path[0])];
  }

  return schema.parse(args);
}

/** What the model is told each tool answers. Rendered into the system prompt. */
export const STORE_COPILOT_TOOL_DESCRIPTIONS: Record<StoreCopilotTool, string> = {
  list_customers:
    "Customers with their storefront order count, counter sale count and lifetime spend across both, newest customer first. For the best customers use sales_report with key customers, which is ranked by spend. Contact details are masked. Args: limit (1-20), search (name, phone or email).",
  list_inventory:
    'Stock levels with a computed state, lowest stock first. A product sold by size, colour or another option is listed under "options", one row per option. Args: filter ("all" | "low" | "out"), limit (1-20).',
  list_orders:
    'Online orders with totals, status, items and city, newest first. Counter sales are not in this list. Args: limit (1-20), status ("PENDING" | "CONFIRMED" | "PROCESSING" | "COMPLETED" | "CANCELLED"), search (order number, customer name or phone).',
  list_products:
    'Catalogue entries with price, stock and status, newest first. Args: limit (1-20), search (part of the title or SKU; use one or two words), status ("ACTIVE" | "DRAFT" | "ARCHIVED").',
  sales_report:
    'One of the dashboard reports. Every report except "customers" counts online orders only, so for how much was sold use sales_summary. "customers" ranks by lifetime spend, whatever the range. Args: key ("overview" | "revenues" | "orders" | "products" | "customers" | "merchandising" | "abandoned-carts" | "incomplete-orders"), range ("30d" | "90d" | "12m").',
  sales_summary:
    'How much was sold over a period: online orders and counter sales, counted and totalled, separately and together. Call it twice to compare two periods. Args: period ("today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month" | "this_year" | "last_year" | "last_7_days" | "last_30_days"). Only for dates no period covers, such as a named month, leave period out and send from and to (YYYY-MM-DD, both included).',
  store_overview:
    "Today's and this month's revenue, online order count and counter sale count, all-time order and product counts, pending orders, recent online orders, and all-time best sellers. Start here for general questions. It says nothing about stock: use list_inventory for that. No args."
};

/* -------------------------------------------------------------------------- */
/*                                   Actions                                   */
/* -------------------------------------------------------------------------- */

/**
 * The three changes a merchant may approve from the chat.
 *
 * Exactly the three the external AI API already exposes, and for the same
 * reason: each is a thin shell over the service the dashboard's own buttons
 * call, so slug and SKU uniqueness, the coupon invariants and the fake-order
 * re-scoring that hangs off a cancellation all still happen. Nothing here can
 * reach a write path the merchant does not already have on screen.
 *
 * Deletion is absent, and not by oversight. A coupon expires and a product can
 * be set back to DRAFT, but nothing an assistant does should be unrecoverable.
 */
export const storeCopilotActionSchema = z.discriminatedUnion("type", [
  z.object({
    body: aiCouponCreateBodySchema,
    type: z.literal("create_coupon")
  }),
  z.object({
    body: aiProductUpdateBodySchema,
    productId: z.string().trim().min(1),
    type: z.literal("update_product")
  }),
  z.object({
    orderId: z.string().trim().min(1),
    status: aiOrderStatusUpdateSchema,
    type: z.literal("update_order_status")
  })
]);

export type StoreCopilotAction = z.infer<typeof storeCopilotActionSchema>;
export type StoreCopilotActionType = StoreCopilotAction["type"];

/** How each action is introduced to the merchant above the Confirm button. */
export const STORE_COPILOT_ACTION_LABELS: Record<StoreCopilotActionType, string> = {
  create_coupon: "Create a discount code",
  update_order_status: "Change an order's status",
  update_product: "Update a product"
};

/* -------------------------------------------------------------------------- */
/*                              The chat itself                                */
/* -------------------------------------------------------------------------- */

export const storeCopilotMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  role: z.enum(["assistant", "user"])
});

export type StoreCopilotMessage = z.infer<typeof storeCopilotMessageSchema>;

/**
 * One question, with as much of the conversation as is worth carrying.
 *
 * The history arrives from the browser rather than a table: this assistant
 * answers from the store's live data every turn, so a transcript is context for
 * phrasing ("and last month?") and never a source of facts. Bounded at six turns
 * because a longer one costs the merchant's own API allowance for a question
 * that has usually moved on.
 */
export const storeCopilotAskSchema = z.object({
  history: z.array(storeCopilotMessageSchema).max(6).default([]),
  message: z
    .string()
    .trim()
    .min(1, "Ask a question about your store.")
    .max(1000, "That question is too long — try asking it in a sentence or two.")
});

export type StoreCopilotAskInput = z.input<typeof storeCopilotAskSchema>;

/**
 * Which engine wrote the answer, always shown.
 *
 * `offline` is not a failure state: it is the deterministic briefing built from
 * the store's own numbers, which is what a merchant with no provider key gets,
 * and it is labelled as not being AI at all rather than passed off as one.
 */
export type StoreCopilotSource = "gemini" | "offline" | "openai";

/**
 * The proposal as the merchant reads it, built on the server.
 *
 * The chat component is handed these rows rather than the action object so it
 * can render a confirmation card without importing the schemas — and so the
 * merchant is shown the field names the store uses ("Discount", "Expires")
 * rather than the wire names the API takes.
 */
export type StoreCopilotActionPreview = {
  label: string;
  rows: Array<{ label: string; value: string }>;
};

export type StoreCopilotReply = {
  /** A change awaiting the merchant's Confirm, or null. */
  action: StoreCopilotAction | null;
  /** How that change is shown above the Confirm button. Null when there is none. */
  actionPreview: StoreCopilotActionPreview | null;
  answer: string;
  followUps: string[];
  source: StoreCopilotSource;
  /** The tools the answer was built from, so the merchant can see its evidence. */
  used: StoreCopilotTool[];
  warnings: string[];
};

export type StoreCopilotActionResult =
  | {
      message: string;
      ok: true;
    }
  | {
      error: string;
      ok: false;
    };
