/**
 * Linked-payment schedules (לוח תשלומים צמוד מדד): a series of payments — rent,
 * instalments to a contractor, alimony — each linked to the index known on its
 * payment date relative to one base index.
 *
 * Pure functions over a fetched series; the client adds the API request.
 */
import { linkAmount, linkInSeries, round, type IndexPoint } from "./linkage.js";
import { formatDate, formatMonth, knownIndexMonth, monthIndex, type IsoDate, type YearMonth } from "./months.js";

export const MAX_SCHEDULE_PAYMENTS = 360;

/** Add whole months to a calendar date, clamping the day to the end of the target month (31 Jan + 1 = 28/29 Feb). */
export function addMonthsToDate(date: IsoDate, months: number): IsoDate {
  const idx = monthIndex(date) + months;
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: Math.min(date.day, lastDay) };
}

/** `count` payment dates starting at `start`, `intervalMonths` apart (always counted from `start`, so month-end days don't drift). */
export function paymentDates(start: IsoDate, count: number, intervalMonths: number): IsoDate[] {
  return Array.from({ length: count }, (_, i) => addMonthsToDate(start, i * intervalMonths));
}

export interface SchedulePayment {
  n: number;
  date: string;
  /** Index month applied: the index known on the payment date (המדד הידוע). */
  index_month: string;
  index_value: number;
  index_base: string;
  /** "known" = that index is published; "estimated" = not published yet, the latest published index is used. */
  status: "known" | "estimated";
  factor: number;
  change_pct: number;
  linked_amount: number;
  /** Linkage differential (הפרשי הצמדה) of this payment. */
  difference: number;
  floor_applied: boolean;
}

export interface ScheduleTotals {
  payments: number;
  nominal: number;
  linked: number;
  difference: number;
}

export interface ScheduleTable {
  payments: SchedulePayment[];
  totals: ScheduleTotals;
  /** Totals of the payments whose index is already published. */
  known_totals: ScheduleTotals;
  /** Totals of the payments still waiting for their index, at the latest published index. */
  estimated_totals: ScheduleTotals;
}

function totals(rows: SchedulePayment[], amount: number): ScheduleTotals {
  const linked = rows.reduce((s, r) => s + r.linked_amount, 0);
  const nominal = amount * rows.length;
  return { payments: rows.length, nominal: round(nominal, 2), linked: round(linked, 2), difference: round(linked - nominal, 2) };
}

/**
 * Build the schedule. `points` must be a monthly series containing `base` and
 * every published known-index month of the payments, with chaining coefficients.
 * Payments whose known-index month is not published yet use the latest point.
 */
export function buildSchedule(points: IndexPoint[], base: YearMonth, dates: IsoDate[], amount: number, noDecrease = false): ScheduleTable {
  const byPeriod = new Map(points.map((p) => [p.period, p]));
  const basePoint = byPeriod.get(formatMonth(base));
  if (!basePoint) throw new Error(`No published index value for the base month ${formatMonth(base)}`);
  const latest = points[points.length - 1];
  const latestIdx = monthIndex(latest as YearMonth);
  const rows = dates.map((date, i): SchedulePayment => {
    const known = knownIndexMonth(date);
    const future = monthIndex(known) > latestIdx;
    const point = future ? latest : byPeriod.get(formatMonth(known));
    if (!point) throw new Error(`No published index value for ${formatMonth(known)} (payment ${i + 1} on ${formatDate(date)})`);
    const l = linkInSeries(points, basePoint, point);
    const { result, floor_applied } = linkAmount(amount, l.ratio, noDecrease);
    return {
      n: i + 1,
      date: formatDate(date),
      index_month: point.period,
      index_value: point.value,
      index_base: point.base,
      status: future ? "estimated" : "known",
      factor: round(l.ratio, 6),
      change_pct: round((l.ratio - 1) * 100, 3),
      linked_amount: round(result, 2),
      difference: round(result - amount, 2),
      floor_applied,
    };
  });
  return {
    payments: rows,
    totals: totals(rows, amount),
    known_totals: totals(rows.filter((r) => r.status === "known"), amount),
    estimated_totals: totals(rows.filter((r) => r.status === "estimated"), amount),
  };
}
