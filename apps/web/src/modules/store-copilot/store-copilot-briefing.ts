import type { AiReportResponse } from "../ai/ai.schema";
import { AI_REPORT_SCHEMAS } from "../ai/ai.schema";
import {
  asksWhatIsSoldOut,
  classifyStoreCopilotQuestion,
  isBanglaQuestion
} from "./store-copilot-intent";
import { storeCopilotToolRunners } from "./store-copilot-tools";
import type { StoreCopilotTool } from "./store-copilot.schema";

/**
 * The answer a store gets with no provider key — and the answer every store
 * gets when its provider is down.
 *
 * This is not a placeholder. It reads the same tools the model reads and states
 * the same figures, in the language it was asked in; what it cannot do is
 * understand a question it has no keyword for, or hold a conversation across
 * turns. That trade is deliberate: a merchant who has not added a Gemini or
 * OpenAI key still gets today's revenue, their pending orders and their low
 * stock in one sentence each, rather than a page telling them to go and
 * configure something.
 *
 * It is labelled `offline` all the way to the browser, and the chat says in
 * plain words that no AI wrote it. The one thing worse than a template answer
 * is a template answer a merchant believes came from a model.
 */

export type StoreCopilotBriefing = {
  answer: string;
  followUps: string[];
  used: StoreCopilotTool[];
};

/** The chips under an answer. Each one has to route back into this file. */
const ASK = {
  bestCustomers: { bn: "আমার সেরা গ্রাহক কারা?", en: "Who are my best customers?" },
  bestSellers: { bn: "সেরা বিক্রিত পণ্য কোনগুলো?", en: "What are my best sellers?" },
  lowStock: { bn: "কোন পণ্যের স্টক কম?", en: "Which products are low on stock?" },
  month: { bn: "এই মাসে মোট বিক্রি কত?", en: "How much did we sell this month?" },
  orders: { bn: "কয়টা অর্ডার পেন্ডিং আছে?", en: "How many orders are pending?" },
  soldOut: { bn: "কোন পণ্য স্টক আউট?", en: "Which products are out of stock?" }
};

export async function composeStoreCopilotBriefing(
  storeId: string,
  question: string
): Promise<StoreCopilotBriefing> {
  const bangla = isBanglaQuestion(question);
  const say = (en: string, bn: string) => (bangla ? bn : en);
  const ask = (...keys: Array<keyof typeof ASK>) =>
    keys.map((key) => ASK[key][bangla ? "bn" : "en"]);
  const intent = classifyStoreCopilotQuestion(question);

  if (intent === "coupons") {
    return {
      answer: say(
        "Drafting a discount code needs the AI, and it did not write this answer. You can create one yourself from Coupons in the dashboard menu.",
        "কুপন তৈরি করে দিতে AI লাগে, আর এই উত্তরটি AI লেখেনি। ড্যাশবোর্ডের মেনু থেকে Coupons পেজে গিয়ে আপনি নিজেই কুপন বানাতে পারবেন।"
      ),
      followUps: ask("month", "bestSellers"),
      used: []
    };
  }

  if (intent === "inventory") {
    const soldOut = asksWhatIsSoldOut(question);
    const inventory = await storeCopilotToolRunners.list_inventory(storeId, {
      filter: soldOut ? "out" : "low",
      limit: 10
    });
    const rows = [
      ...inventory.data.map((item) => ({ name: item.title, stock: item.stockQuantity })),
      ...inventory.options.map((item) => ({
        name: `${item.product} (${item.option})`,
        stock: item.stockQuantity
      }))
    ].sort((left, right) => left.stock - right.stock);

    return {
      answer: paragraphs([
        rows.length
          ? soldOut
            ? say("Out of stock:", "স্টক শেষ:")
            : say("Low or out of stock, lowest first:", "স্টক কম বা শেষ, সবচেয়ে কম আগে:")
          : soldOut
            ? say("Nothing is out of stock.", "কোনো পণ্যের স্টক শেষ হয়নি।")
            : say("Nothing is low or out of stock.", "কোনো পণ্যের স্টক কম বা শেষ নয়।"),
        ...rows
          .slice(0, 10)
          .map((row) =>
            row.stock <= 0
              ? say(`${row.name} — out of stock`, `${row.name} — স্টক শেষ`)
              : say(`${row.name} — ${row.stock} left`, `${row.name} — ${row.stock}টি আছে`)
          )
      ]),
      followUps: ask(soldOut ? "lowStock" : "soldOut", "orders"),
      used: ["list_inventory"]
    };
  }

  if (intent === "customers") {
    // The report ranks every customer. The list is newest first, so ranking a
    // page of it would crown the best of whoever signed up last.
    const report = readCustomersReport(
      await storeCopilotToolRunners.sales_report(storeId, { key: "customers", range: "30d" })
    );
    const top = report?.topCustomers.slice(0, 5) ?? [];

    return {
      answer: paragraphs([
        report
          ? say(
              `${report.metrics.total} ${plural(report.metrics.total, "customer", "customers")} in all.`,
              `মোট গ্রাহক ${report.metrics.total} জন।`
            )
          : "",
        report && top.length
          ? say("Your best by lifetime spend:", "এ পর্যন্ত সবচেয়ে বেশি কেনাকাটা করেছেন:")
          : say("Nobody has bought anything yet.", "এখনো কেউ কিছু কেনেননি।"),
        ...top.map((customer) => {
          const spent = money(customer.purchased.toFixed(2), report?.currency ?? "BDT");

          return say(
            `${customer.name} — ${spent} across ${purchaseWords(customer)}`,
            `${customer.name} — ${spent}, ${purchaseWordsBangla(customer)}`
          );
        })
      ]),
      followUps: ask("bestSellers", "month"),
      used: ["sales_report"]
    };
  }

  const overview = await storeCopilotToolRunners.store_overview(storeId);
  const { currency, summary } = overview;
  const today = money(summary.todayRevenue, currency);
  const month = money(summary.thisMonthRevenue, currency);
  const todayCounts = say(
    `${countWords(summary.todayOrders, summary.todaySales)}`,
    countWordsBangla(summary.todayOrders, summary.todaySales)
  );
  const monthCounts = say(
    `${countWords(summary.thisMonthOrders, summary.thisMonthSales)}`,
    countWordsBangla(summary.thisMonthOrders, summary.thisMonthSales)
  );
  const used: StoreCopilotTool[] = ["store_overview"];

  if (intent === "products") {
    const top = overview.topProducts.slice(0, 5);

    return {
      answer: paragraphs([
        top.length
          ? say("Your best sellers of all time:", "এ পর্যন্ত সবচেয়ে বেশি বিক্রি হয়েছে:")
          : say(
              "Nothing has sold yet, so there is no ranking.",
              "এখনো কিছু বিক্রি হয়নি, তাই কোনো তালিকা নেই।"
            ),
        ...top.map((product) =>
          say(
            `${product.title} — ${product.quantitySold} sold, ${money(product.revenue, currency)}`,
            `${product.title} — ${product.quantitySold}টি বিক্রি, ${money(product.revenue, currency)}`
          )
        ),
        say(
          `You have ${summary.totalProducts} ${plural(summary.totalProducts, "product", "products")} in the catalogue.`,
          `ক্যাটালগে মোট ${summary.totalProducts}টি পণ্য আছে।`
        )
      ]),
      followUps: ask("lowStock", "month"),
      used
    };
  }

  if (intent === "orders") {
    const recent = overview.recentOrders.slice(0, 5);

    return {
      answer: paragraphs([
        say(
          `${summary.todayOrders} ${plural(summary.todayOrders, "order", "orders")} today and ${summary.thisMonthOrders} this month, not counting cancelled ones.`,
          `আজ ${summary.todayOrders}টি আর এই মাসে ${summary.thisMonthOrders}টি অর্ডার এসেছে (বাতিল বাদে)।`
        ),
        say(
          `${summary.pendingOrders} ${plural(summary.pendingOrders, "is", "are")} waiting to be processed, out of ${summary.totalOrders} all time.`,
          `${summary.pendingOrders}টি পেন্ডিং আছে। এ পর্যন্ত মোট অর্ডার ${summary.totalOrders}টি।`
        ),
        ...(recent.length ? [say("Most recent:", "সর্বশেষ:")] : []),
        ...recent.map(
          (order) =>
            `${order.orderNumber} — ${money(order.totalAmount, order.currency || currency)}, ${
              bangla
                ? (ORDER_STATUS_BANGLA[order.status] ?? order.status)
                : order.status.toLowerCase()
            }, ${order.customerName}`
        )
      ]),
      followUps: ask("month", "bestCustomers"),
      used
    };
  }

  if (intent === "revenue") {
    return {
      answer: paragraphs([
        say(`Today: ${today} from ${todayCounts}.`, `আজ: ${today} (${todayCounts})।`),
        say(`This month: ${month} from ${monthCounts}.`, `এই মাসে: ${month} (${monthCounts})।`)
      ]),
      followUps: ask("bestSellers", "orders"),
      used
    };
  }

  const name = overview.store?.name ?? say("Your store", "আপনার স্টোর");

  return {
    answer: paragraphs([
      say(
        `${name} today: ${today} from ${todayCounts}.`,
        `${name}, আজ: ${today} (${todayCounts})।`
      ),
      say(`This month: ${month} from ${monthCounts}.`, `এই মাসে: ${month} (${monthCounts})।`),
      say(
        `${summary.pendingOrders} ${plural(summary.pendingOrders, "order is", "orders are")} waiting to be processed.`,
        `${summary.pendingOrders}টি অর্ডার পেন্ডিং আছে।`
      )
    ]),
    followUps: ask("orders", "lowStock", "bestSellers"),
    used
  };
}

const ORDER_STATUS_BANGLA: Record<string, string> = {
  CANCELLED: "বাতিল",
  COMPLETED: "সম্পন্ন",
  CONFIRMED: "কনফার্মড",
  PENDING: "পেন্ডিং",
  PROCESSING: "প্রসেসিং"
};

/** `data` crosses the report envelope as `unknown`, and is null for a store that is gone. */
function readCustomersReport(report: AiReportResponse) {
  const parsed = AI_REPORT_SCHEMAS.customers.safeParse(report.data);

  return parsed.success ? parsed.data : null;
}

function paragraphs(lines: string[]) {
  return lines.filter(Boolean).join("\n");
}

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

/** "3 online orders and 1 counter sale": the two things a revenue figure is made of. */
function countWords(orders: number, sales: number) {
  return `${orders} online ${plural(orders, "order", "orders")} and ${sales} counter ${plural(sales, "sale", "sales")}`;
}

function countWordsBangla(orders: number, sales: number) {
  return `অনলাইন অর্ডার ${orders}টি, কাউন্টার সেল ${sales}টি`;
}

/** "3 orders", "2 sales", "1 order and 2 sales": a customer buys online and at the counter. */
function purchaseWords(customer: { orders: number; sales: number }) {
  return [
    customer.orders ? `${customer.orders} ${plural(customer.orders, "order", "orders")}` : "",
    customer.sales ? `${customer.sales} ${plural(customer.sales, "sale", "sales")}` : ""
  ]
    .filter(Boolean)
    .join(" and ");
}

function purchaseWordsBangla(customer: { orders: number; sales: number }) {
  return [
    customer.orders ? `${customer.orders}টি অর্ডার` : "",
    customer.sales ? `${customer.sales}টি কাউন্টার সেল` : ""
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Money as the rest of the app states it: a string, never a float.
 *
 * The services hand over `"1240.00"` for exactly that reason, so this formats
 * rather than computes — a briefing that rounded would disagree with the
 * dashboard by a taka and there would be no way to tell which was right.
 */
function money(amount: string, currency: string) {
  return `${currency} ${amount}`;
}
