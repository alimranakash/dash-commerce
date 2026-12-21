import {
  buildDailySalesReport,
  reportPagination,
  summarizeDailySales,
  type DailySalesReport,
  type ReportRange
} from "./sale-daily-report";
import { getDailyReturnFacts } from "./sale-return.repository";
import { getDailySaleTransactions, getDailySalesFacts } from "./sale.repository";

export type DailyReportStore = {
  currency: string;
  id: string;
  name: string;
  organizationId: string;
};

/**
 * One period's report — a day, a week, a month, a year or a custom span — for
 * the store the session resolved.
 *
 * The totals are summed by the database; only the page of the transaction
 * table being shown is read as rows, and its size comes from those totals, so
 * a busy period costs the same as a quiet one. Every query is scoped by the
 * store's organization and id through `dailyReportWhere` — the request can
 * choose the period, the page and nothing else.
 */
export async function getDailySalesReport(
  store: DailyReportStore,
  request: { all: boolean; page: number; range: ReportRange },
  clock: { now: Date; timeZone: string; today: string }
): Promise<DailySalesReport> {
  const scope = { organizationId: store.organizationId, storeId: store.id };
  const [facts, returns] = await Promise.all([
    getDailySalesFacts(scope, request.range),
    getDailyReturnFacts(scope, request.range)
  ]);
  const figures = summarizeDailySales(facts);
  const pagination = reportPagination(figures.transactionCount, request.page, request.all);
  const records =
    pagination.take > 0 && pagination.total > 0
      ? await getDailySaleTransactions(scope, request.range, pagination)
      : [];

  return buildDailySalesReport({
    currency: store.currency,
    dateGroups: facts.byDate,
    figures,
    now: clock.now,
    pagination,
    range: request.range,
    records,
    returns,
    storeName: store.name,
    timeZone: clock.timeZone,
    today: clock.today
  });
}
