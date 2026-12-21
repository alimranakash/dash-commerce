/**
 * A business day typed as `YYYY-MM-DD`, stored as midnight where the saving
 * server runs — how a sale's `saleDate` has always been stored, and so how a
 * return's `returnDate` is too. The daily report's window logic
 * (`saleDateWindow`) is what reads either back as a day.
 */
export function parseSaleDate(value: string) {
  const date = new Date(`${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    throw new Error("Use a valid sale date.");
  }

  return date;
}
