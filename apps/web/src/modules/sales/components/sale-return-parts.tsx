import Link from "next/link";
import { saleDayOf } from "../sale-daily-report";
import { saleRefundMethodLabel, saleReturnHref } from "../sale-return";
import { formatSaleMoney } from "../sale-scan";

type Money = { toString(): string };

const CARD =
  "rounded-xl border border-[#ececf5] bg-white p-5 shadow-[0_8px_24px_rgba(62,54,114,0.04)]";

export function SaleReturnStatusBadge({ status }: { status: string }) {
  const cancelled = status === "CANCELLED";

  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${cancelled ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}
    >
      {cancelled ? "Cancelled" : "Returned"}
    </span>
  );
}

/** A stored business day (`saleDate`, `returnDate`) in words. A date, not a moment, so it is formatted in UTC. */
export function formatBusinessDay(value: Date) {
  const day = saleDayOf(value);

  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`)
  );
}

export function formatMoneyValue(value: Money | null | undefined, currency: string) {
  return formatSaleMoney(Number(value?.toString() ?? 0), currency);
}

/** Every return recorded on one sale, cancelled ones too, on the sale's page. */
export function SaleReturnsPanel({
  currency,
  returns
}: {
  currency: string;
  returns: ReadonlyArray<{
    creditAmount: Money;
    dueReduction: Money;
    id: string;
    items: ReadonlyArray<{ quantity: number }>;
    refundAmount: Money;
    refundMethod: string;
    returnDate: Date;
    returnNumber: string;
    status: string;
  }>;
}) {
  if (returns.length === 0) {
    return null;
  }

  return (
    <section className={CARD}>
      <h2 className="m-0 text-base font-semibold">Returns</h2>
      <p className="mt-1 text-xs text-[#777985]">
        Items brought back from this sale, and what went back to the customer.
      </p>
      {returns.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead className="bg-[#f7f7fa] text-[#565762]">
              <tr>
                <th className="rounded-l-lg p-3">Return</th>
                <th className="p-3">Date</th>
                <th className="p-3">Units</th>
                <th className="p-3">Worth</th>
                <th className="p-3">Off the balance</th>
                <th className="p-3">Refunded</th>
                <th className="rounded-r-lg p-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {returns.map((saleReturn) => (
                <tr
                  className={`border-b border-[#efeff5] ${saleReturn.status === "CANCELLED" ? "text-[#9a9bab]" : ""}`}
                  key={saleReturn.id}
                >
                  <td className="p-3 font-semibold">
                    <Link className="text-[#6d3cf5]" href={saleReturnHref(saleReturn.id)}>
                      {saleReturn.returnNumber}
                    </Link>
                  </td>
                  <td className="p-3">{formatBusinessDay(saleReturn.returnDate)}</td>
                  <td className="p-3">
                    {saleReturn.items.reduce((sum, item) => sum + item.quantity, 0)}
                  </td>
                  <td className="p-3">{formatMoneyValue(saleReturn.creditAmount, currency)}</td>
                  <td className="p-3">{formatMoneyValue(saleReturn.dueReduction, currency)}</td>
                  <td className="p-3">
                    {formatMoneyValue(saleReturn.refundAmount, currency)}
                    {Number(saleReturn.refundAmount.toString()) > 0 ? (
                      <span className="block text-[#85869a]">
                        {saleRefundMethodLabel(saleReturn.refundMethod)}
                      </span>
                    ) : null}
                  </td>
                  <td className="p-3">
                    <SaleReturnStatusBadge status={saleReturn.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
