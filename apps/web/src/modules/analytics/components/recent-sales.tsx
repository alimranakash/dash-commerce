import Link from "next/link";
import { DashboardCard } from "../../../components/dashboard/dashboard-card";
import { DAILY_REPORT_PATH, formatReportMoney } from "../../sales/sale-daily-report";
import type { DashboardRevenueTrend } from "../analytics.types";

type RecentSalesProps = {
  currency: string;
  trend: DashboardRevenueTrend;
};

/*
 * Revenue for each of the last fourteen business days, stacked by where it
 * came from: storefront orders underneath, sales recorded on the Sales page on
 * top. Every figure is `buildRevenueTrend`'s, which counts exactly what the
 * Today and Month cards count.
 */
export function RecentSales({ currency, trend }: RecentSalesProps) {
  const totals = trend.days.reduce(
    (sum, day) => ({
      onlineCents: sum.onlineCents + day.onlineCents,
      salesCents: sum.salesCents + day.salesCents,
      totalCents: sum.totalCents + day.totalCents
    }),
    { onlineCents: 0, salesCents: 0, totalCents: 0 }
  );
  const scale = niceScale(Math.max(...trend.days.map((day) => day.totalCents), 0));
  const money = (cents: number) => formatReportMoney(cents, currency);

  return (
    <DashboardCard
      action={
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[11px] text-[#50515d]">
          <LegendItem label="Orders" swatch="bg-[#7c5cff]" value={money(totals.onlineCents)} />
          <LegendItem label="Sales" swatch="bg-[#e8590c]" value={money(totals.salesCents)} />
        </div>
      }
      className="min-h-[330px]"
      title="Recent Sales"
    >
      {totals.totalCents === 0 ? (
        <div className="grid min-h-[245px] place-items-center rounded-lg border border-dashed border-[#dedceb] bg-[#fafaff] px-6 text-center">
          <div>
            <p className="text-sm font-semibold text-[#33343e]">No sales in the last {trend.days.length} days</p>
            <p className="mt-1 text-xs text-[#858691]">Orders and completed sales will appear here.</p>
          </div>
        </div>
      ) : (
        <>
          <div className="flex h-[245px] gap-2">
            {/* The value axis: a label per gridline, recessive. */}
            <div aria-hidden="true" className="relative w-10 shrink-0 pb-7 pt-4 text-right text-[9px] text-[#888995]">
              <div className="relative h-full">
                {scale.ticks.map((tick) => (
                  <span className="absolute right-0 -translate-y-1/2" key={tick} style={{ top: `${100 - (tick / scale.maxCents) * 100}%` }}>
                    {compactMoney(tick)}
                  </span>
                ))}
              </div>
            </div>

            <div className="relative min-w-0 flex-1 px-2 pb-7 pt-4">
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-7 top-4">
                {scale.ticks.map((tick) => (
                  <div
                    className={`absolute inset-x-0 border-t ${tick === 0 ? "border-[#dedceb]" : "border-[#f0eff6]"}`}
                    key={tick}
                    style={{ top: `${100 - (tick / scale.maxCents) * 100}%` }}
                  />
                ))}
              </div>

              <div aria-hidden="true" className="relative flex h-full items-end gap-1 sm:gap-2">
                {trend.days.map((day, index) => {
                  const onlineHeight = (day.onlineCents / scale.maxCents) * 100;
                  const salesHeight = (day.salesCents / scale.maxCents) * 100;
                  // Kept inside the card at either end of the axis.
                  const tooltipAlign =
                    index < 3 ? "left-0" : index > trend.days.length - 4 ? "right-0" : "left-1/2 -translate-x-1/2";

                  return (
                    // The whole column is the hover target, so an empty day still answers.
                    <div className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-[2px]" key={day.day}>
                      <div className="relative h-0 w-full">
                        <div className={`pointer-events-none absolute bottom-full z-20 mb-1.5 hidden w-max rounded-md bg-[#202027] px-2.5 py-2 text-[10px] leading-4 text-white shadow-lg group-hover:block ${tooltipAlign}`}>
                          <strong className="block font-semibold">{dayLabel(day.day, "long")}</strong>
                          <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-[#7c5cff]" />Orders {money(day.onlineCents)}</span>
                          <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-[#e8590c]" />Sales {money(day.salesCents)}</span>
                          <strong className="mt-0.5 block font-semibold">Total {money(day.totalCents)}</strong>
                        </div>
                      </div>
                      {day.salesCents > 0 ? (
                        <div
                          className="w-full max-w-9 rounded-t-[4px] bg-[#e8590c] transition group-hover:bg-[#c94d0a]"
                          style={{ height: `${salesHeight}%`, minHeight: 3 }}
                        />
                      ) : null}
                      {day.onlineCents > 0 ? (
                        <div
                          className={`w-full max-w-9 bg-[#7c5cff] transition group-hover:bg-[#6841ed] ${day.salesCents > 0 ? "" : "rounded-t-[4px]"}`}
                          style={{ height: `${onlineHeight}%`, minHeight: 3 }}
                        />
                      ) : null}

                      <span className="absolute top-full mt-2 whitespace-nowrap text-[9px] text-[#888995]">
                        {index === 0 || day.day.endsWith("-01") ? dayLabel(day.day, "short") : Number(day.day.slice(8))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <table className="sr-only">
            <caption>Orders and sales by day, last {trend.days.length} days</caption>
            <thead>
              <tr><th scope="col">Day</th><th scope="col">Orders</th><th scope="col">Sales</th><th scope="col">Total</th></tr>
            </thead>
            <tbody>
              {trend.days.map((day) => (
                <tr key={day.day}>
                  <th scope="row">{dayLabel(day.day, "long")}</th>
                  <td>{money(day.onlineCents)}</td>
                  <td>{money(day.salesCents)}</td>
                  <td>{money(day.totalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#50515d]">
            <span>
              Last {trend.days.length} days · <strong className="font-semibold text-[#1f2029]">{money(totals.totalCents)}</strong>
            </span>
            <Link className="font-semibold text-[#6d3cf5]" href={DAILY_REPORT_PATH}>
              Sales Report
            </Link>
          </div>
        </>
      )}
    </DashboardCard>
  );
}

function LegendItem({ label, swatch, value }: { label: string; swatch: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${swatch}`} />
      <span>{label}</span>
      <strong className="font-semibold text-[#1f2029]">{value}</strong>
    </span>
  );
}

/** A round top for the value axis, and the four gridlines under it. */
function niceScale(maxCents: number) {
  if (maxCents <= 0) {
    return { maxCents: 100, ticks: [0, 25, 50, 75, 100] };
  }

  const rawStep = maxCents / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rawStep) ?? 10) * magnitude;

  return { maxCents: step * 4, ticks: [0, step, step * 2, step * 3, step * 4] };
}

function compactMoney(cents: number) {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 1, notation: "compact" }).format(cents / 100);
}

/** A business day as words. The day is a date, not an instant, so it is read in UTC. */
function dayLabel(day: string, style: "long" | "short") {
  return new Intl.DateTimeFormat(
    "en",
    style === "long"
      ? { day: "numeric", month: "short", timeZone: "UTC", weekday: "short" }
      : { day: "numeric", month: "short", timeZone: "UTC" }
  ).format(new Date(`${day}T00:00:00Z`));
}
