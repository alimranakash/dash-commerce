import { Suspense } from "react";
import { DashboardShell } from "../../../../components/dashboard/dashboard-shell";
import {
  DailySalesReportError,
  DailySalesReportHeader,
  DailySalesReportSection,
  DailySalesReportSkeleton
} from "../../../../modules/sales/components/daily-sales-report";
import {
  dailyReportClock,
  dailyReportHref,
  parseReportPage,
  parseReportPeriod,
  parseReportRange,
  REPORT_PERIOD_LABELS,
  reportRangeFor
} from "../../../../modules/sales/sale-daily-report";
import { requireStore } from "../../../../modules/stores/queries";

type DailySalesReportPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Counter sales over one business day, a calendar week, month or year, or any
 * span of days. Guarded as the sales list is — the store is the session's, and
 * every figure is read within it — and, like the list, open to any team member:
 * it shows nothing the list does not.
 */
export default async function DailySalesReportPage({ searchParams }: DailySalesReportPageProps) {
  const store = await requireStore();
  const params = await searchParams;
  const now = new Date();
  const { timeZone, today } = dailyReportClock(store.timezone, now);
  const range = parseReportRange(
    { date: params.date, from: params.from, period: params.period, to: params.to },
    today
  );
  const page = parseReportPage(params.page);
  const all = params.all === "1";
  const period = parseReportPeriod(params.period);
  const fallback = reportRangeFor(period === "custom" ? "day" : period, today);

  return (
    <DashboardShell storeSlug={store.slug}>
      <section className="mx-auto grid max-w-[1480px] gap-4">
        <DailySalesReportHeader range={range ?? fallback} timeZone={timeZone} today={today} />
        {range ? (
          // Keyed by what was asked for, so a new period or page shows the
          // skeleton instead of the last period's figures under the new dates.
          <Suspense
            fallback={<DailySalesReportSkeleton />}
            key={`${range.period}:${range.from}:${range.to}:${page}:${all ? "all" : ""}`}
          >
            <DailySalesReportSection
              clock={{ now, timeZone, today }}
              request={{ all, page, range }}
              store={{
                currency: store.currency,
                id: store.id,
                name: store.name,
                organizationId: store.organizationId
              }}
            />
          </Suspense>
        ) : (
          <DailySalesReportError
            href={dailyReportHref(fallback)}
            linkLabel={`Show ${REPORT_PERIOD_LABELS[fallback.period].current.toLowerCase()}`}
            message="Pick a date with the calendar above, or open today's report."
            title="That isn't a valid date"
          />
        )}
      </section>
    </DashboardShell>
  );
}
