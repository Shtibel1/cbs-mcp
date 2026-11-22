/**
 * Month helpers. Public inputs use ISO months (YYYY-MM); the CBS API wants
 * MM-YYYY for periods and MM-DD-YYYY (US order!) for calculator dates.
 */

export interface YearMonth {
  year: number;
  month: number;
}

const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseMonth(value: string, what = "month"): YearMonth {
  const m = MONTH_RE.exec(value.trim());
  if (!m) throw new Error(`Invalid ${what} "${value}": expected YYYY-MM, e.g. 2025-11`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error(`Invalid ${what} "${value}": month must be 01-12`);
  if (year < 1950) throw new Error(`Invalid ${what} "${value}": CBS price indices start in 1951`);
  return { year, month };
}

export function formatMonth({ year, month }: YearMonth): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** MM-YYYY, the period format of /index/data/price. */
export function apiPeriod({ year, month }: YearMonth): string {
  return `${String(month).padStart(2, "0")}-${year}`;
}

export function monthIndex({ year, month }: YearMonth): number {
  return year * 12 + (month - 1);
}

export function fromMonthIndex(index: number): YearMonth {
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function addMonths(ym: YearMonth, delta: number): YearMonth {
  return fromMonthIndex(monthIndex(ym) + delta);
}

export function monthsBetween(a: YearMonth, b: YearMonth): number {
  return monthIndex(b) - monthIndex(a);
}

export interface IsoDate extends YearMonth {
  day: number;
}

export function parseDate(value: string, what = "date"): IsoDate {
  const m = DATE_RE.exec(value.trim());
  if (!m) throw new Error(`Invalid ${what} "${value}": expected YYYY-MM-DD`);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error(`Invalid ${what} "${value}": no such calendar day`);
  }
  return { year, month, day };
}

export function formatDate({ year, month, day }: IsoDate): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** MM-DD-YYYY: the CBS calculator parses dates in US order (01-06-2023 is 6 January). */
export function calculatorDate({ year, month, day }: IsoDate): string {
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}-${year}`;
}

/** Today's calendar date in Israel. */
export function israelToday(now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parseDate(parts);
}

/**
 * The "known index" (המדד הידוע) on a date: CBS publishes the index for month M
 * on the 15th of month M+1 at 18:30, so on days 1-15 the latest known index is
 * for M-2 and from the 16th it is M-1. This mirrors the official CBS calculator
 * (which uses the same rule); when the 15th falls on a weekend or holiday the
 * real publication can shift by a day.
 */
export function knownIndexMonth(date: IsoDate): YearMonth {
  return addMonths(date, date.day <= 15 ? -2 : -1);
}

/** Approximate publication date (15th of the following month) of a monthly index. */
export function publicationDate(ym: YearMonth): string {
  const next = addMonths(ym, 1);
  return formatDate({ ...next, day: 15 });
}
