/**
 * Year-by-year change of a CBS index: December-over-December (or Q4-over-Q4)
 * "annual inflation", annual-average change and year-to-date change for the
 * current year. Pure functions over chain-linked observations, so every
 * comparison stays correct across CBS base changes.
 */

import { continuousSeries, type IndexPoint, round } from "./linkage.js";

/** Bank of Israel inflation target range (annual CPI, since 2003). */
export const BOI_TARGET_BAND = { low: 1, high: 3, since_year: 2003 } as const;

export interface AnnualChangeRow {
  year: number;
  /** True when the year-end period (December / Q4) is published. */
  complete: boolean;
  /** Last period used for this year: YYYY-12 / YYYY-Q4, or the latest published period for a partial year. */
  through: string;
  /**
   * Chain-linked change from the previous year-end to `through`, percent:
   * December-over-December for complete years, year-to-date otherwise.
   */
  change_pct: number | null;
  /** 12-month change of the year-end period exactly as published by CBS (complete years only). */
  published_pct: number | null;
  /** Change of the annual average vs the previous year's average (both years complete). */
  average_change_pct: number | null;
  /** Only for the headline CPI: whether a complete year's published rate (else change_pct) is inside the BOI 1-3% target range. */
  within_target?: boolean | null;
}

export interface AnnualChangesSummary {
  complete_years: number;
  /** Compound change over all complete years in the table, percent. */
  cumulative_pct: number | null;
  /** Geometric mean of the complete years' changes, percent per year. */
  average_annual_pct: number | null;
  highest: { year: number; change_pct: number } | null;
  lowest: { year: number; change_pct: number } | null;
  /** Only for the headline CPI. */
  years_within_target?: number;
  years_above_target?: number;
  years_below_target?: number;
}

export interface AnnualChangesTable {
  years: AnnualChangeRow[];
  /** Requested years that have no observations (before the series starts, or not published yet). */
  missing_years: number[];
  summary: AnnualChangesSummary;
  /** Rescalings without a base change that were repaired (e.g. the CPI's division by 100 in January 1985). */
  scale_breaks: { period: string; factor: number }[];
}

/** Year-end period number: 12 for monthly series, 4 for quarterly. */
const periodsPerYear = (frequency: "monthly" | "quarterly") => (frequency === "monthly" ? 12 : 4);
const sub = (p: IndexPoint) => p.month ?? p.quarter ?? 0;

/**
 * Build the year-by-year table for `startYear..endYear` from an ascending
 * series that also covers the year before `startYear` (needed as the base of
 * the first year). Pass `target` to evaluate years against an inflation target.
 */
export function annualChanges(
  points: IndexPoint[],
  frequency: "monthly" | "quarterly",
  startYear: number,
  endYear: number,
  target?: { low: number; high: number; since_year: number },
): AnnualChangesTable {
  const perYear = periodsPerYear(frequency);
  const { values, scale_breaks } = continuousSeries(points);
  const byYear = new Map<number, { point: IndexPoint; value: number }[]>();
  points.forEach((point, i) => {
    const list = byYear.get(point.year) ?? [];
    list.push({ point, value: values[i] });
    byYear.set(point.year, list);
  });
  const yearEnd = (year: number) => byYear.get(year)?.find((x) => sub(x.point) === perYear);
  const average = (year: number) => {
    const list = byYear.get(year);
    if (!list || list.length < perYear) return undefined;
    return list.reduce((s, x) => s + x.value, 0) / list.length;
  };

  const years: AnnualChangeRow[] = [];
  const missing: number[] = [];
  for (let year = startYear; year <= endYear; year++) {
    const list = byYear.get(year);
    if (!list?.length) {
      missing.push(year);
      continue;
    }
    const prevEnd = yearEnd(year - 1);
    const end = yearEnd(year);
    const last = end ?? list[list.length - 1];
    const ratio = prevEnd ? last.value / prevEnd.value : undefined;
    const prevAvg = average(year - 1);
    const avg = average(year);
    const row: AnnualChangeRow = {
      year,
      complete: Boolean(end),
      through: last.point.period,
      change_pct: ratio === undefined ? null : round((ratio - 1) * 100, 2),
      published_pct: end ? end.point.percent_change_yoy : null,
      average_change_pct: prevAvg && avg ? round((avg / prevAvg - 1) * 100, 2) : null,
    };
    if (target) {
      // Judge on the official published rate when there is one (computed values can differ in the second decimal).
      const rate = row.published_pct ?? row.change_pct;
      row.within_target = row.complete && rate !== null && year >= target.since_year ? rate >= target.low && rate <= target.high : null;
    }
    years.push(row);
  }

  const done = years.filter((r): r is AnnualChangeRow & { change_pct: number } => r.complete && r.change_pct !== null);
  const product = done.reduce((p, r) => p * (1 + r.change_pct / 100), 1);
  const summary: AnnualChangesSummary = {
    complete_years: done.length,
    cumulative_pct: done.length ? round((product - 1) * 100, 2) : null,
    average_annual_pct: done.length ? round((product ** (1 / done.length) - 1) * 100, 2) : null,
    highest: done.length ? pick(done, (a, b) => b.change_pct > a.change_pct) : null,
    lowest: done.length ? pick(done, (a, b) => b.change_pct < a.change_pct) : null,
  };
  if (target) {
    const judged = done.filter((r) => r.year >= target.since_year);
    const rate = (r: AnnualChangeRow & { change_pct: number }) => r.published_pct ?? r.change_pct;
    summary.years_within_target = judged.filter((r) => r.within_target).length;
    summary.years_above_target = judged.filter((r) => rate(r) > target.high).length;
    summary.years_below_target = judged.filter((r) => rate(r) < target.low).length;
  }
  return { years, missing_years: missing, summary, scale_breaks };
}

function pick<T extends { year: number; change_pct: number }>(rows: T[], better: (a: T, b: T) => boolean) {
  const best = rows.reduce((a, b) => (better(a, b) ? b : a));
  return { year: best.year, change_pct: best.change_pct };
}
