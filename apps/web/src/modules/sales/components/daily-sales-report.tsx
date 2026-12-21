import { CalendarDays, ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { DashboardQueryForm } from "../../../components/dashboard/dashboard-query-form";
import { errorForLog } from "../../notifications/notifications.redact";
import {
  customReportRange,
  DAILY_REPORT_PATH,
  dailyReportHref,
  formatReportMoney,
  REPORT_DAILY_BREAKDOWN_MAX_DAYS,
  REPORT_PERIOD_LABELS,
  REPORT_PERIODS,
  reportRangeAnchor,
  reportRangeDays,
  reportRangeFor,
  reportRangeLabel,
  saleReturnsListHref,
  salesListHref,
  shiftReportRange,
  type DailySalesReport,
  type ReportRange
} from "../sale-daily-report";
import { getDailySalesReport, type DailyReportStore } from "../sale-daily-report.service";
import { SaleStatusBadge } from "./sale-badges";
import { DailySalesReportPrint } from "./daily-sales-report-print";

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";

const DATE_INPUT = "h-10 rounded-lg border border-[#e5e3f1] bg-white px-3 text-sm outline-none";

/**
 * The title, the period tabs, the date pickers and the arrows that step a
 * whole period at a time — drawn at once, before the figures arrive.
 */
export function DailySalesReportHeader({
  range,
  timeZone,
  today
}: {
  range: ReportRange;
  timeZone: string;
  today: string;
}) {
  const previous = shiftReportRange(range, -1);
  const next = shiftReportRange(range, 1);
  const anchor = reportRangeAnchor(range, today);
  const current = range.period === "custom" ? null : reportRangeFor(range.period, today);
  const days = reportRangeDays(range);
  const unit = range.period === "custom" ? "period" : range.period;
  const formKey = `${range.period}:${range.from}:${range.to}`;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Sales</p>
          <h1 className="m-0 text-2xl font-semibold text-[#20212a]">Sales Report</h1>
          <p className="mt-2 text-sm text-[#777985]">
            {reportRangeLabel(range)} ·{" "}
            {days > 1 ? `${days} business days` : "business day"} in {timeZone}
          </p>
        </div>
        <Link
          className="secondary link-button inline-flex h-10 items-center"
          href="/dashboard/sales"
        >
          Back to Sales
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <nav
          aria-label="Report period"
          className="inline-flex h-10 items-center gap-1 rounded-lg border border-[#e5e3f1] bg-white p-1"
        >
          {REPORT_PERIODS.map((period) => (
            <Link
              aria-current={period === range.period ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${period === range.period ? "bg-[#7c3aed] text-white" : "text-[#555660] hover:bg-[#f7f7f9]"}`}
              href={dailyReportHref(
                period === "custom"
                  ? customReportRange(range.from, range.to)
                  : reportRangeFor(period, anchor)
              )}
              key={period}
            >
              {REPORT_PERIOD_LABELS[period].tab}
            </Link>
          ))}
        </nav>
        {previous.from >= "1970-01-01" ? (
          <Link
            aria-label={`Previous ${unit}`}
            className="secondary link-button inline-flex h-10 items-center"
            href={dailyReportHref(previous)}
            title={reportRangeLabel(previous)}
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </Link>
        ) : null}
        <DashboardQueryForm actionPath={DAILY_REPORT_PATH} className="flex flex-wrap items-center gap-2">
          <input name="period" type="hidden" value={range.period} />
          {range.period === "custom" ? (
            <>
              <label className="sr-only" htmlFor="daily-report-from">
                First day
              </label>
              <input
                className={DATE_INPUT}
                defaultValue={range.from}
                id="daily-report-from"
                key={`from:${formKey}`}
                max={today}
                name="from"
                required
                type="date"
              />
              <span className="text-xs text-[#777985]">to</span>
              <label className="sr-only" htmlFor="daily-report-to">
                Last day
              </label>
              <input
                className={DATE_INPUT}
                defaultValue={range.to}
                id="daily-report-to"
                key={`to:${formKey}`}
                max={today}
                name="to"
                required
                type="date"
              />
            </>
          ) : (
            <>
              <label className="sr-only" htmlFor="daily-report-date">
                {range.period === "day" ? "Business date" : `Any day in the ${range.period}`}
              </label>
              <input
                className={DATE_INPUT}
                defaultValue={anchor}
                id="daily-report-date"
                key={`date:${formKey}`}
                max={today}
                name="date"
                required
                title={range.period === "day" ? undefined : `Any day in the ${range.period}`}
                type="date"
              />
            </>
          )}
          <button
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#7c3aed] px-4 text-xs font-semibold text-white"
            type="submit"
          >
            <CalendarDays aria-hidden="true" className="h-3.5 w-3.5" /> Show
          </button>
        </DashboardQueryForm>
        {next.from <= today ? (
          <Link
            aria-label={`Next ${unit}`}
            className="secondary link-button inline-flex h-10 items-center"
            href={dailyReportHref(next)}
            title={reportRangeLabel(next)}
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        ) : null}
        {current && current.from !== range.from ? (
          <Link
            className="secondary link-button inline-flex h-10 items-center"
            href={dailyReportHref(current)}
          >
            {REPORT_PERIOD_LABELS[range.period].current}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Reads the day and draws it, or says it could not. The read is the only part
 * that can fail at runtime, so it is the only part caught; the reason goes to
 * the log, never to the page.
 */
export async function DailySalesReportSection({
  clock,
  request,
  store
}: {
  clock: { now: Date; timeZone: string; today: string };
  request: { all: boolean; page: number; range: ReportRange };
  store: DailyReportStore;
}) {
  let report: DailySalesReport;

  try {
    report = await getDailySalesReport(store, request, clock);
  } catch (error) {
    console.error(`[sales] daily report failed: ${errorForLog(error)}`);

    return (
      <DailySalesReportError
        href={dailyReportHref(request.range)}
        linkLabel="Try again"
        message="Nothing was changed — this report only reads your sales. Try again in a moment."
        title="The report could not be loaded"
      />
    );
  }

  return <DailySalesReportView report={report} />;
}

export function DailySalesReportView({ report }: { report: DailySalesReport }) {
  const money = (cents: number) => formatReportMoney(cents, report.currency);
  const { cancelled, completed, drafts, methods, outstanding, returned } = report.figures;
  const { returns } = report;
  const empty = report.figures.transactionCount === 0;
  // "this day" or "this period", wherever the page names what it covers.
  const span = `this ${report.noun}`;

  return (
    <>
      <section className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
        <p className="m-0 text-xs leading-5 text-[#777985]">
          Generated {report.generatedAt} · times in {report.timeZone}.
          {report.isOpen
            ? ` ${report.noun === "day" ? "Today" : "This period includes today, so it"} is still open: the figures grow as sales are saved.`
            : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <DailySalesReportPrint report={report} />
        </div>
      </section>

      {report.isFuture ? (
        <Notice tone="warn">
          {report.noun === "day" ? "This date is" : "This period starts"} after today in{" "}
          {report.timeZone}, so it has no sales yet.
        </Notice>
      ) : null}

      {empty ? (
        <section className={`${CARD} grid min-h-[220px] place-items-center text-center`}>
          <div>
            <h2 className="m-0 text-lg font-semibold text-[#20212a]">
              No sales {report.noun === "day" ? "on" : "in"} {report.rangeLabel}
            </h2>
            <p className="mt-2 text-sm text-[#777985]">
              No completed, returned or cancelled sale is dated {span}.
            </p>
            {report.isOpen ? (
              <Link
                className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]"
                href="/dashboard/sales/new"
              >
                New Sale
              </Link>
            ) : null}
          </div>
        </section>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <AnswerCard
              hint={`${completed.count} completed ${plural(completed.count, "sale")}`}
              label="Sold"
              value={money(completed.totalCents)}
            />
            <AnswerCard
              hint={`Paid amounts recorded on ${span}'s completed sales`}
              label="Received"
              value={money(completed.paidCents)}
            />
            <AnswerCard
              hint={`${completed.withDueCount} ${plural(completed.withDueCount, "sale")} from ${span} still owe`}
              label={`Still unpaid from ${span}`}
              value={money(completed.dueCents)}
            />
            <AnswerCard
              hint={`${returned.count} ${plural(returned.count, "sale")} dated ${span}, now returned`}
              label="Returned"
              value={money(returned.totalCents)}
            />
          </div>

          {report.breakdown.length ? <BreakdownTable money={money} report={report} /> : null}

          <div className="grid gap-4 xl:grid-cols-2">
            <section className={CARD}>
              <h2 className="m-0 text-base font-semibold text-[#20212a]">Sales</h2>
              <p className="mt-1 text-xs text-[#777985]">Completed sales dated {span}.</p>
              <dl className="mt-4 grid gap-2 text-sm">
                <Line label="Gross sales" value={money(completed.grossCents)} />
                <Line label="Line discounts" value={`− ${money(completed.lineDiscountCents)}`} />
                <Line label="Sale discounts" value={`− ${money(completed.saleDiscountCents)}`} />
                <Line label="Net sales" strong value={money(completed.netCents)} />
                <Line label="Tax" value={`+ ${money(completed.taxCents)}`} />
                <Line label="Shipping" value={`+ ${money(completed.shippingCents)}`} />
                <Line
                  label={`Total billed · ${completed.count} ${plural(completed.count, "sale")}`}
                  strong
                  value={money(completed.totalCents)}
                />
                <Line label="Received" value={money(completed.paidCents)} />
                <Line label="Still due" value={money(completed.dueCents)} />
              </dl>
            </section>

            <section className={CARD}>
              <h2 className="m-0 text-base font-semibold text-[#20212a]">Payment methods</h2>
              <p className="mt-1 text-xs text-[#777985]">
                Completed sales dated {span}, by the method recorded on each.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[420px] border-collapse text-left text-xs">
                  <thead className="bg-[#f7f7f9] text-[#34353e]">
                    <tr>
                      <th className="rounded-l-md px-3 py-2.5 font-medium">Method</th>
                      <th className="px-3 py-2.5 text-right font-medium">Sales</th>
                      <th className="px-3 py-2.5 text-right font-medium">Billed</th>
                      <th className="px-3 py-2.5 text-right font-medium">Received</th>
                      <th className="rounded-r-md px-3 py-2.5 text-right font-medium">Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {methods.map((row) => (
                      <tr
                        className={`border-b border-[#efeff4] ${row.count ? "text-[#34353e]" : "text-[#a2a3b0]"}`}
                        key={row.method}
                      >
                        <td className="px-3 py-2.5 font-semibold">{row.label}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{row.count}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {money(row.totalCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                          {money(row.paidCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {money(row.dueCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold text-[#20212a]">
                      <td className="px-3 py-2.5">Total</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{completed.count}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {money(completed.totalCents)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {money(completed.paidCents)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {money(completed.dueCents)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="mb-0 mt-3 text-[11px] leading-5 text-[#777985]">
                Each sale records one method, so a payment split across two is counted under the one
                on the sale. Rocket is not a method on the sale form; Rocket payments recorded as
                Other are counted there.
              </p>
            </section>
          </div>
        </>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={CARD}>
          <h2 className="m-0 text-base font-semibold text-[#20212a]">Money owed</h2>
          <p className="mt-1 text-xs text-[#777985]">
            Completed sales that still owe, at today&apos;s balances — not money received.
          </p>
          <dl className="mt-4 grid gap-2 text-sm">
            <Line label={`From ${span}'s sales`} value={money(outstanding.thisDayCents)} />
            <Line
              label={`From ${report.noun === "day" ? "earlier days" : "before this period"}, still unpaid`}
              value={money(outstanding.earlierCents)}
            />
            <Line
              label={`Total outstanding up to ${report.noun === "day" ? "this date" : "the end of this period"} · ${outstanding.count} ${plural(outstanding.count, "sale")}`}
              strong
              value={money(outstanding.totalCents)}
            />
          </dl>
        </section>

        <section className={CARD}>
          <h2 className="m-0 text-base font-semibold text-[#20212a]">Returns and voids</h2>
          <p className="mt-1 text-xs text-[#777985]">
            Sales dated {span}, now returned or cancelled. Kept out of Sold and Received above.
          </p>
          <dl className="mt-4 grid gap-2 text-sm">
            <Line
              label={
                <Link
                  className="font-semibold text-[#6d3cf5]"
                  href={salesListHref(report.range, "RETURNED")}
                >
                  Returned · {returned.count} {plural(returned.count, "sale")}
                </Link>
              }
              value={money(returned.totalCents)}
            />
            <Line label="…paid on them before the return" value={money(returned.paidCents)} />
            <Line
              label={
                <Link
                  className="font-semibold text-[#6d3cf5]"
                  href={salesListHref(report.range, "CANCELLED")}
                >
                  Voided / cancelled · {cancelled.count} {plural(cancelled.count, "sale")}
                </Link>
              }
              value={money(cancelled.totalCents)}
            />
            <Line label="…paid amounts recorded on them" value={money(cancelled.paidCents)} />
            <Line
              label={
                <Link className="font-semibold text-[#6d3cf5]" href={saleReturnsListHref(report.range)}>
                  Returns recorded {span} · {returns.count} {plural(returns.count, "return")}
                </Link>
              }
              value={money(returns.creditCents)}
            />
            <Line label="…refunded to customers" value={money(returns.refundCents)} />
            {returns.dueReductionCents > 0 ? (
              <Line label="…taken off balances they owed" value={money(returns.dueReductionCents)} />
            ) : null}
          </dl>
          <p className="mb-0 mt-3 text-[11px] leading-5 text-[#777985]">
            Returns recorded are dated by the day the items came back, from Sales Returns. The sale
            they came from stays counted on the day it was sold — in Sold while anything on it is
            kept, under Returned once everything has come back.
            {drafts.count ? (
              <>
                {" "}
                <Link
                  className="font-semibold text-[#6d3cf5]"
                  href={salesListHref(report.range, "DRAFT")}
                >
                  {drafts.count} {plural(drafts.count, "draft")}
                </Link>{" "}
                dated {span} {drafts.count === 1 ? "is" : "are"} not counted anywhere until
                completed.
              </>
            ) : null}
          </p>
        </section>
      </div>

      {empty ? null : <TransactionTable money={money} report={report} />}

      <details className={CARD}>
        <summary className="cursor-pointer text-sm font-semibold text-[#20212a]">
          How these figures are worked out
        </summary>
        <ul className="mb-0 mt-3 grid gap-2 pl-5 text-xs leading-5 text-[#555660]">
          <li>
            A sale belongs to the sale date chosen on it — the date the sales list filters by and
            the receipt prints. Times are shown in {report.timeZone}.
          </li>
          <li>
            <strong>Sold</strong> is completed sales only. Gross sales are price × quantity before
            any discount; net sales are gross less line and sale discounts; total billed is net
            sales plus tax and shipping.
          </li>
          <li>
            <strong>Received</strong> is the paid amount recorded on those completed sales, by the
            payment method on each. StoreIM keeps one paid amount per sale, not a list of payments,
            so a balance paid on a later day is counted on the day of the sale, not the day it was
            paid.
          </li>
          <li>
            <strong>Still unpaid</strong> is what those sales owe now.{" "}
            <strong>Total outstanding</strong> adds every earlier completed sale that still owes; it
            uses today&apos;s balances, so for a past date it is not what was owed at the end of
            that day.
          </li>
          <li>
            A week runs Saturday to Friday. A week, a month or a custom span of up to{" "}
            {REPORT_DAILY_BREAKDOWN_MAX_DAYS} days is broken down by day; a year or a longer span,
            by month. The breakdown is the same completed sales as Sold, so it adds up to it.
          </li>
          <li>
            <strong>Returned</strong> and <strong>voided / cancelled</strong> sales are counted only
            in their own section — never as sales, received money or negative sales — so nothing is
            counted twice. Drafts are not counted.
          </li>
          <li>Storefront orders are not counter sales; they are in Orders and Transactions.</li>
        </ul>
      </details>
    </>
  );
}

function TransactionTable({
  money,
  report
}: {
  money: (cents: number) => string;
  report: DailySalesReport;
}) {
  const { pagination } = report;
  const dated = report.noun === "period";

  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-base font-semibold text-[#20212a]">Transactions</h2>
        <p className="m-0 text-xs text-[#777985]">
          {pagination.from}–{pagination.to} of {pagination.total} · completed, returned and
          cancelled, {dated ? "by date, then " : ""}oldest first
        </p>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[880px] border-collapse text-left text-xs">
          <thead className="bg-[#f7f7f9] text-[#34353e]">
            <tr>
              <th className="rounded-l-md px-4 py-3 font-medium">Sale No</th>
              {dated ? <th className="px-3 py-3 font-medium">Date</th> : null}
              <th className="px-3 py-3 font-medium">Time</th>
              <th className="px-3 py-3 font-medium">Customer</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-3 py-3 text-right font-medium">Total</th>
              <th className="px-3 py-3 text-right font-medium">Paid</th>
              <th className="px-3 py-3 text-right font-medium">Due</th>
              <th className="rounded-r-md px-4 py-3 font-medium">Payment</th>
            </tr>
          </thead>
          <tbody>
            {report.transactions.map((row) => (
              <tr className="border-b border-[#efeff4] transition hover:bg-[#fcfbff]" key={row.id}>
                <td className="px-4 py-3 font-semibold text-[#34353e]">
                  <Link
                    className="text-[#6d3cf5]"
                    href={`/dashboard/sales/${encodeURIComponent(row.id)}`}
                  >
                    {row.number}
                  </Link>
                </td>
                {dated ? (
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums text-[#555660]">
                    {row.date}
                  </td>
                ) : null}
                <td className="px-3 py-3 tabular-nums text-[#555660]">{row.time}</td>
                <td className="px-3 py-3">
                  {row.customer ?? <span className="text-[#85869a]">Walk-in</span>}
                </td>
                <td className="px-3 py-3">
                  <SaleStatusBadge status={row.status} />
                </td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">
                  {money(row.totalCents)}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{money(row.paidCents)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(row.dueCents)}</td>
                <td className="px-4 py-3">{row.method}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          {pagination.all ? (
            <Link
              className="secondary link-button inline-flex h-9 items-center"
              href={dailyReportHref(report.range)}
            >
              Back to pages
            </Link>
          ) : (
            <>
              {pagination.page > 1 ? (
                <Link
                  className="secondary link-button inline-flex h-9 items-center"
                  href={dailyReportHref(report.range, { page: pagination.page - 1 })}
                >
                  Previous
                </Link>
              ) : null}
              <span className="text-[#777985]">
                Page {pagination.page} of {pagination.pageCount}
              </span>
              {pagination.page < pagination.pageCount ? (
                <Link
                  className="secondary link-button inline-flex h-9 items-center"
                  href={dailyReportHref(report.range, { page: pagination.page + 1 })}
                >
                  Next
                </Link>
              ) : null}
            </>
          )}
        </div>
        {!pagination.all && pagination.pageCount > 1 ? (
          <Link
            className="font-semibold text-[#6d3cf5]"
            href={dailyReportHref(report.range, { all: true })}
          >
            Show all {pagination.total} to print
          </Link>
        ) : null}
        {pagination.truncated ? (
          <span className="font-semibold text-amber-700">
            Only the first {pagination.to} are shown. The totals above include every sale.
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** The period's completed sales a day (or a month) at a time; each row opens its own report. */
function BreakdownTable({
  money,
  report
}: {
  money: (cents: number) => string;
  report: DailySalesReport;
}) {
  const { completed } = report.figures;
  const byMonth = report.breakdownUnit === "month";

  return (
    <section className={CARD}>
      <h2 className="m-0 text-base font-semibold text-[#20212a]">
        {byMonth ? "By month" : "By day"}
      </h2>
      <p className="mt-1 text-xs text-[#777985]">
        Completed sales of each {byMonth ? "month" : "day"} in {report.rangeLabel}. Open one for its
        own report.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-left text-xs">
          <thead className="bg-[#f7f7f9] text-[#34353e]">
            <tr>
              <th className="rounded-l-md px-3 py-2.5 font-medium">{byMonth ? "Month" : "Date"}</th>
              <th className="px-3 py-2.5 text-right font-medium">Sales</th>
              <th className="px-3 py-2.5 text-right font-medium">Billed</th>
              <th className="px-3 py-2.5 text-right font-medium">Received</th>
              <th className="rounded-r-md px-3 py-2.5 text-right font-medium">Due</th>
            </tr>
          </thead>
          <tbody>
            {report.breakdown.map((row) => (
              <tr
                className={`border-b border-[#efeff4] ${row.count ? "text-[#34353e]" : "text-[#a2a3b0]"}`}
                key={row.key}
              >
                <td className="px-3 py-2.5 font-semibold">
                  <Link className={row.count ? "text-[#6d3cf5]" : ""} href={row.href}>
                    {row.label}
                  </Link>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{row.count}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(row.totalCents)}</td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {money(row.paidCents)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(row.dueCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold text-[#20212a]">
              <td className="px-3 py-2.5">Total</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{completed.count}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {money(completed.totalCents)}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{money(completed.paidCents)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{money(completed.dueCents)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export function DailySalesReportSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the report" className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div className={`${CARD} h-[104px] animate-pulse`} key={index} />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className={`${CARD} h-[320px] animate-pulse`} />
        <div className={`${CARD} h-[320px] animate-pulse`} />
      </div>
      <div className={`${CARD} h-[280px] animate-pulse`} />
    </div>
  );
}

export function DailySalesReportError({
  href,
  linkLabel,
  message,
  title
}: {
  href: string;
  linkLabel: string;
  message: string;
  title: string;
}) {
  return (
    <section className={`${CARD} grid min-h-[220px] place-items-center text-center`} role="alert">
      <div>
        <TriangleAlert aria-hidden="true" className="mx-auto h-7 w-7 text-amber-600" />
        <h2 className="mb-0 mt-3 text-lg font-semibold text-[#20212a]">{title}</h2>
        <p className="mt-2 text-sm text-[#777985]">{message}</p>
        <Link
          className="mt-4 inline-flex h-10 items-center rounded-lg border border-[#7c3aed] px-4 text-xs font-semibold text-[#6d3cf5]"
          href={href}
        >
          {linkLabel}
        </Link>
      </div>
    </section>
  );
}

function AnswerCard({ hint, label, value }: { hint: string; label: string; value: string }) {
  return (
    <section className={CARD}>
      <span className="text-xs font-semibold text-[#777985]">{label}</span>
      <strong className="mt-2 block text-xl tabular-nums text-[#20212a]">{value}</strong>
      <span className="mt-1 block text-[11px] text-[#85869a]">{hint}</span>
    </section>
  );
}

function Line({ label, strong, value }: { label: ReactNode; strong?: boolean; value: string }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-[#ececf5] pt-2 font-semibold text-[#20212a]" : "text-[#555660]"}`}
    >
      <dt>{label}</dt>
      <dd className="m-0 tabular-nums">{value}</dd>
    </div>
  );
}

function Notice({ children, tone }: { children: ReactNode; tone: "warn" }) {
  return (
    <p
      className={`m-0 rounded-xl border px-5 py-3 text-sm font-semibold ${tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800" : ""}`}
      role="status"
    >
      {children}
    </p>
  );
}

function plural(count: number, word: string) {
  return count === 1 ? word : `${word}s`;
}
