/**
 * When an SMS automation runs. Pure, with no database or clock of its own, so
 * `verify-sms-automations` can drive it through months, DST changes and missed
 * runs without waiting for any of them.
 *
 * Everything is reckoned on the store's wall clock. "Every month at 10:00" is a
 * promise about the seller's 10:00 on the same day of the month, so a period is
 * added to the date and time as the seller reads them and only then turned into
 * an instant — adding 30 days of milliseconds would drift a day a month, and
 * adding 7 × 24 hours would move a reminder an hour across a DST change.
 */

export type AutomationFrequency = "EVERY_3_DAYS" | "MONTHLY" | "WEEKLY";

export const AUTOMATION_FREQUENCY_LABELS: Record<AutomationFrequency, string> = {
  EVERY_3_DAYS: "Every 3 days",
  MONTHLY: "Every month",
  WEEKLY: "Every week"
};

/** A date and time as a person in the store reads it: what `<input type="datetime-local">` holds. */
export type WallClock = { day: number; hour: number; minute: number; month: number; year: number };

const WALL_CLOCK_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-12-24T10:00" → its parts, or null for anything that is not a real minute of a real day. */
export function parseWallClock(value: string): WallClock | null {
  const match = WALL_CLOCK_PATTERN.exec(value.trim());

  if (!match) {
    return null;
  }

  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number
  ];

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59
  ) {
    return null;
  }

  return { day, hour, minute, month, year };
}

export function formatWallClock(wall: WallClock) {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");

  return `${pad(wall.year, 4)}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`;
}

/** The instant a wall-clock time names in a timezone. */
export function wallClockToInstant(wall: WallClock, timeZone: string): Date {
  const local = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  // Two passes: the offset is read at a first guess and again at the answer,
  // which settles it for every zone but the hour a DST change skips.
  const guess = local - offsetMs(local, timeZone);

  return new Date(local - offsetMs(guess, timeZone));
}

/** The wall-clock time an instant reads as in a timezone, to the minute. */
export function instantToWallClock(instant: Date, timeZone: string): WallClock {
  const local = new Date(instant.getTime() + offsetMs(instant.getTime(), timeZone));

  return {
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    month: local.getUTCMonth() + 1,
    year: local.getUTCFullYear()
  };
}

/**
 * The anchor moved on by `count` periods. A month keeps the anchor's day and
 * clamps it to the month's last day, counted from the anchor each time, so a
 * reminder anchored on the 31st goes out on 28 February and on 31 March again,
 * rather than sliding to the 28th for good.
 */
export function addPeriods(
  anchor: WallClock,
  frequency: AutomationFrequency,
  count: number
): WallClock {
  if (frequency === "MONTHLY") {
    const monthIndex = anchor.month - 1 + count;
    const year = anchor.year + Math.floor(monthIndex / 12);
    const month = (((monthIndex % 12) + 12) % 12) + 1;

    return { ...anchor, day: Math.min(anchor.day, daysInMonth(year, month)), month, year };
  }

  const days = (frequency === "EVERY_3_DAYS" ? 3 : 7) * count;
  const moved = new Date(
    Date.UTC(anchor.year, anchor.month - 1, anchor.day + days, anchor.hour, anchor.minute)
  );

  return {
    day: moved.getUTCDate(),
    hour: anchor.hour,
    minute: anchor.minute,
    month: moved.getUTCMonth() + 1,
    year: moved.getUTCFullYear()
  };
}

/**
 * The first run at or after `from`: the anchor itself when that is still
 * ahead, otherwise the next whole period after it. A run the server missed
 * while it was down is therefore skipped, never sent late — three reminders
 * arriving at once is worse than one arriving three days later.
 */
export function occurrenceFrom(
  anchor: WallClock,
  frequency: AutomationFrequency,
  timeZone: string,
  from: Date
): Date {
  const anchorAt = wallClockToInstant(anchor, timeZone);

  if (anchorAt.getTime() >= from.getTime()) {
    return anchorAt;
  }

  // A lower bound on how many periods have passed, so a years-old anchor does
  // not walk forward one period at a time. A month is counted as 31 days and a
  // day period loses one for DST, so the estimate can only ever undershoot.
  const periodMs = (frequency === "MONTHLY" ? 31 : frequency === "WEEKLY" ? 7 : 3) * DAY_MS;
  const start = Math.max(0, Math.floor((from.getTime() - anchorAt.getTime()) / periodMs) - 1);

  for (let count = start; count < start + 1000; count += 1) {
    const at = wallClockToInstant(addPeriods(anchor, frequency, count), timeZone);

    if (at.getTime() >= from.getTime()) {
      return at;
    }
  }

  // Unreachable for any real date; a run a year out is a safe answer if it ever is.
  return new Date(from.getTime() + 366 * DAY_MS);
}

/**
 * The run after the one happening at `now`: strictly later, so a tick that
 * lands exactly on a run's minute cannot schedule that same minute again.
 */
export function nextRunAfter(
  anchor: WallClock,
  frequency: AutomationFrequency,
  timeZone: string,
  now: Date
): Date {
  return occurrenceFrom(anchor, frequency, timeZone, new Date(now.getTime() + 1));
}

/** What the form offers a new automation: tomorrow at 10:00, the store's time. */
export function defaultStartsAt(now: Date, timeZone: string) {
  const today = instantToWallClock(now, timeZone);
  const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));

  return formatWallClock({
    day: next.getUTCDate(),
    hour: 10,
    minute: 0,
    month: next.getUTCMonth() + 1,
    year: next.getUTCFullYear()
  });
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** How far the zone's wall clock is ahead of UTC at an instant, in milliseconds. */
function offsetMs(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric"
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const local = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour") % 24,
    part("minute"),
    part("second")
  );

  return local - Math.floor(instant / 1000) * 1000;
}
