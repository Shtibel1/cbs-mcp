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
