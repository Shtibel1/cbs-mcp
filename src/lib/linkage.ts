/**
 * Chain-linking math for CBS price indices.
 *
 * CBS periodically moves an index to a new base (e.g. CPI "Average 2022" ->
 * "Average 2024" in January 2025). Values on different bases are not
 * comparable directly; they are linked with the published chaining
 * coefficients. When requested with coef=true the API attaches to every
 * observation its value on each older base (`prevBase`), which is exactly the
 * published value times the cumulative coefficient, unrounded. These helpers
 * use those values to compare any two observations correctly.
 */

export interface PrevBaseValue {
  base: string;
  value: number;
  /** Coefficient between this base and the next newer one, as published. */
  coefficient: number;
}

export interface IndexPoint {
  /** YYYY-MM for monthly series, YYYY-Qn for quarterly series. */
  period: string;
  year: number;
  /** 1-12 for monthly series. */
  month?: number;
  /** 1-4 for quarterly series. */
  quarter?: number;
  /** Published index value on `base`. */
  value: number;
  base: string;
  /** Change vs the previous period, percent, as published. */
  percent_change: number | null;
  /** Change vs the same period a year earlier, percent, as published. */
  percent_change_yoy: number | null;
  /** Values of this observation on older bases (only when fetched with coefficients). */
  prev_bases?: PrevBaseValue[];
}

export function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Value of an observation expressed on `base`, or undefined when no coefficient is available. */
export function valueOnBase(point: IndexPoint, base: string): number | undefined {
  if (point.base === base) return point.value;
  return point.prev_bases?.find((b) => b.base === base)?.value;
}

export interface LinkResult {
  /** to / from after both are expressed on a common base. */
  ratio: number;
  /** Base both values were compared on (the older of the two). */
  common_base: string;
  from_value_on_common_base: number;
  to_value_on_common_base: number;
  /**
   * Factor applied on top of the plain published-value ratio (1 when both
   * observations share a base). Same meaning as the CBS calculator's
   * `chaining_coefficient`.
   */
  chaining_coefficient: number;
}

/** Compare two observations of the same index across base changes. */
export function link(from: IndexPoint, to: IndexPoint): LinkResult {
  let fromCommon: number | undefined;
  let toCommon: number | undefined;
  let common: string;
  const toOnFromBase = valueOnBase(to, from.base);
  if (toOnFromBase !== undefined) {
    common = from.base;
    fromCommon = from.value;
    toCommon = toOnFromBase;
  } else {
    const fromOnToBase = valueOnBase(from, to.base);
    if (fromOnToBase === undefined) {
      throw new Error(
        `Cannot link ${from.period} (base ${from.base}) with ${to.period} (base ${to.base}): no chaining coefficient between the two bases`,
      );
    }
    common = to.base;
    fromCommon = fromOnToBase;
    toCommon = to.value;
  }
  const ratio = toCommon / fromCommon;
  return {
    ratio,
    common_base: common,
    from_value_on_common_base: fromCommon,
    to_value_on_common_base: toCommon,
    chaining_coefficient: ratio / (to.value / from.value),
  };
}

export interface BaseChange {
  /** First period published on the new base. */
  period: string;
  from_base: string;
  to_base: string;
  /** Multiply a value on the new base by this to express it on the old base. */
  coefficient: number;
}

/** Base changes inside an ascending series. */
export function baseChanges(points: IndexPoint[]): BaseChange[] {
  const changes: BaseChange[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (prev.base === cur.base) continue;
    const onOld = valueOnBase(cur, prev.base);
    changes.push({
      period: cur.period,
      from_base: prev.base,
      to_base: cur.base,
      coefficient: onOld === undefined ? NaN : round(onOld / cur.value, 6),
    });
  }
  return changes;
}

/**
 * Express every observation of an ascending series on the base of its last
 * observation, giving one continuous, comparable series.
 */
export function rebaseToLatest(points: IndexPoint[]): { base: string; values: number[] } {
  if (points.length === 0) return { base: "", values: [] };
  const latest = points[points.length - 1];
  const values = points.map((p) => {
    if (p.base === latest.base) return p.value;
    const latestOnOld = valueOnBase(latest, p.base);
    if (latestOnOld === undefined) {
      throw new Error(`Cannot rebase ${p.period}: no chaining coefficient from ${p.base} to ${latest.base}`);
    }
    return p.value * (latest.value / latestOnOld);
  });
  return { base: latest.base, values };
}

/** Adjust an amount by an index ratio, optionally never below the original (index floor / רצפת מדד). */
export function linkAmount(amount: number, ratio: number, noDecrease = false): { result: number; floor_applied: boolean } {
  const linked = amount * ratio;
  if (noDecrease && ratio < 1) return { result: amount, floor_applied: true };
  return { result: linked, floor_applied: false };
}

/** True when `b` is the period right after `a` (next month or next quarter). */
function consecutive(a: IndexPoint, b: IndexPoint): boolean {
  if (a.month !== undefined && b.month !== undefined) return b.year * 12 + b.month - (a.year * 12 + a.month) === 1;
  if (a.quarter !== undefined && b.quarter !== undefined) return b.year * 4 + b.quarter - (a.year * 4 + a.quarter) === 1;
  return false;
}

/**
 * Like rebaseToLatest, but also repairs scale breaks that carry no base
 * change. CBS divided the CPI by 100 in January 1985 (8,672.6 -> 113.2 while
 * the base stayed "Average 1980"), and the older chaining coefficients are
 * expressed on the new scale. A break is detected where the step between two
 * consecutive observations contradicts the published period-over-period change
 * by more than a factor of 1.5 (real monthly changes never come close once
 * compared with the published rate); every earlier value is then rescaled so
 * the step matches the published change, using the nearest power of ten when
 * the estimate is within 2% of one. Returns the scale factors applied.
 */
export function continuousSeries(points: IndexPoint[]): {
  base: string;
  values: number[];
  scale_breaks: { period: string; factor: number }[];
} {
  const { base, values } = rebaseToLatest(points);
  const breaks: { period: string; factor: number }[] = [];
  for (let i = points.length - 1; i > 0; i--) {
    const pct = points[i].percent_change;
    if (pct === null || pct <= -100 || !consecutive(points[i - 1], points[i])) continue;
    const expectedPrev = values[i] / (1 + pct / 100);
    let factor = expectedPrev / values[i - 1];
    if (factor < 1.5 && factor > 1 / 1.5) continue;
    // Rescalings are by powers of ten; snap to one when the estimate (limited by the
    // one-decimal published change) is within 2%, so the rounding error does not leak in.
    const power = 10 ** Math.round(Math.log10(factor));
    if (Math.abs(factor / power - 1) < 0.02) factor = power;
    for (let j = 0; j < i; j++) values[j] *= factor;
    breaks.push({ period: points[i].period, factor: round(factor, 6) });
  }
  return { base, values, scale_breaks: breaks.reverse() };
}

/**
 * Link two observations of the same ascending series. Same as link(), except
 * that a scale break between them (see continuousSeries) is taken into account.
 */
export function linkInSeries(points: IndexPoint[], from: IndexPoint, to: IndexPoint): LinkResult {
  const plain = link(from, to);
  let series: ReturnType<typeof continuousSeries>;
  try {
    series = continuousSeries(points);
  } catch {
    return plain;
  }
  if (series.scale_breaks.length === 0) return plain;
  const i = points.indexOf(from);
  const j = points.indexOf(to);
  if (i < 0 || j < 0) return plain;
  const ratio = series.values[j] / series.values[i];
  return { ...plain, ratio, chaining_coefficient: ratio / (to.value / from.value) };
}
