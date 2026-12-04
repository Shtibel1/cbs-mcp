/**
 * Real vs nominal change (שינוי ריאלי): deflate a series of amounts observed
 * in different months — a salary over the years, rent paid, the price of a
 * product or a flat — by a price index, to see whether they kept up with
 * inflation.
 *
 * Pure functions over a fetched, ascending monthly series; the client adds the
 * API request. All comparisons go through continuousSeries, so they stay
 * correct across CBS base changes and the 1985 rescale.
 */
import { continuousSeries, round, type IndexPoint } from "./linkage.js";
import { formatMonth, monthIndex, type YearMonth } from "./months.js";

export const MAX_REAL_VALUES = 120;

export interface RealValueInput {
  month: YearMonth;
  amount: number;
  label?: string;
}

export interface RealValueRow {
  month: string;
  label?: string;
  amount: number;
  index_value: number;
  index_base: string;
  /** The amount in prices of the reference month (amount × index[reference] / index[month]). */
  real_amount: number;
  /** Changes since the previous row, percent (null on the first row). */
  nominal_change_pct: number | null;
  inflation_pct: number | null;
  real_change_pct: number | null;
  /** Changes since the first row, percent. */
  cumulative_nominal_pct: number;
  cumulative_inflation_pct: number;
  cumulative_real_pct: number;
}

export interface RealValuesSummary {
  from: string;
  to: string;
  months: number;
  nominal_change_pct: number;
  inflation_pct: number;
  real_change_pct: number;
  /** Compound annual rates; null for spans shorter than 12 months, where annualising only amplifies noise. */
  nominal_annual_pct: number | null;
  inflation_annual_pct: number | null;
  real_annual_pct: number | null;
  /** True when the last amount buys at least as much as the first one did. */
  kept_up_with_inflation: boolean;
  /** The first amount linked to the last month: what the last amount had to be to merely keep up. */
  inflation_matching_amount: number;
  /** Last amount minus inflation_matching_amount (negative = lost purchasing power). */
  gap: number;
  highest_real: { month: string; label?: string; real_amount: number };
  lowest_real: { month: string; label?: string; real_amount: number };
}

export interface RealValuesTable {
  /** Month whose prices real_amount is expressed in. */
  reference: { month: string; index_value: number; index_base: string };
  rows: RealValueRow[];
  summary: RealValuesSummary;
  scale_breaks: { period: string; factor: number }[];
}

const pct = (ratio: number, digits = 2) => round((ratio - 1) * 100, digits);

/**
 * Build the table. `points` must be an ascending monthly series (with chaining
 * coefficients) containing every input month and the reference month. Inputs
 * are sorted by month; duplicate months are rejected.
 */
export function realValues(points: IndexPoint[], inputs: RealValueInput[], reference: YearMonth): RealValuesTable {
  if (inputs.length < 2) throw new Error("Pass at least two values to compare");
  if (inputs.length > MAX_REAL_VALUES) throw new Error(`At most ${MAX_REAL_VALUES} values can be compared at once`);
  for (const v of inputs) {
    if (!Number.isFinite(v.amount) || v.amount <= 0) throw new Error(`Amounts must be positive numbers (got ${v.amount} for ${formatMonth(v.month)})`);
  }
  const sorted = [...inputs].sort((a, b) => monthIndex(a.month) - monthIndex(b.month));
  for (let i = 1; i < sorted.length; i++) {
    if (monthIndex(sorted[i].month) === monthIndex(sorted[i - 1].month)) {
      throw new Error(`Month ${formatMonth(sorted[i].month)} appears more than once`);
    }
  }

  const { values, scale_breaks } = continuousSeries(points);
  const position = new Map(points.map((p, i) => [p.period, i]));
  const at = (ym: YearMonth, what: string) => {
    const i = position.get(formatMonth(ym));
    if (i === undefined) throw new Error(`No published index value for ${formatMonth(ym)} (${what})`);
    return i;
  };
  const refIdx = at(reference, "reference month");
  const refValue = values[refIdx];

  const idx = sorted.map((v) => at(v.month, v.label ? `value "${v.label}"` : "value"));
  const first = sorted[0];
  const firstIndex = values[idx[0]];
  const rows: RealValueRow[] = sorted.map((v, k) => {
    const i = idx[k];
    const p = points[i];
    const row: RealValueRow = {
      month: p.period,
      ...(v.label ? { label: v.label } : {}),
      amount: v.amount,
      index_value: p.value,
      index_base: p.base,
      real_amount: round((v.amount * refValue) / values[i], 2),
      nominal_change_pct: null,
      inflation_pct: null,
      real_change_pct: null,
      cumulative_nominal_pct: pct(v.amount / first.amount),
      cumulative_inflation_pct: pct(values[i] / firstIndex),
      cumulative_real_pct: pct(v.amount / first.amount / (values[i] / firstIndex)),
    };
    if (k > 0) {
      const prev = sorted[k - 1];
      const inflation = values[i] / values[idx[k - 1]];
      row.nominal_change_pct = pct(v.amount / prev.amount);
      row.inflation_pct = pct(inflation);
      row.real_change_pct = pct(v.amount / prev.amount / inflation);
    }
    return row;
  });

  const last = sorted[sorted.length - 1];
  const months = monthIndex(last.month) - monthIndex(first.month);
  const nominal = last.amount / first.amount;
  const inflation = values[idx[idx.length - 1]] / firstIndex;
  const real = nominal / inflation;
  const annual = (ratio: number) => (months >= 12 ? pct(ratio ** (12 / months)) : null);
  const matching = first.amount * inflation;
  const extreme = (better: (a: RealValueRow, b: RealValueRow) => boolean) => {
    const r = rows.reduce((a, b) => (better(a, b) ? b : a));
    return { month: r.month, ...(r.label ? { label: r.label } : {}), real_amount: r.real_amount };
  };
  const refPoint = points[refIdx];
  return {
    reference: { month: refPoint.period, index_value: refPoint.value, index_base: refPoint.base },
    rows,
    summary: {
      from: rows[0].month,
      to: rows[rows.length - 1].month,
      months,
      nominal_change_pct: pct(nominal),
      inflation_pct: pct(inflation),
      real_change_pct: pct(real),
      nominal_annual_pct: annual(nominal),
      inflation_annual_pct: annual(inflation),
      real_annual_pct: annual(real),
      kept_up_with_inflation: real >= 1,
      inflation_matching_amount: round(matching, 2),
      gap: round(last.amount - matching, 2),
      highest_real: extreme((a, b) => b.real_amount > a.real_amount),
      lowest_real: extreme((a, b) => b.real_amount < a.real_amount),
    },
    scale_breaks,
  };
}
