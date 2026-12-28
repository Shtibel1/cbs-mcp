/**
 * Rent and housing services inside the CPI (דיור ושכר דירה).
 *
 * The CPI "Housing" group (120450) measures the cost of housing *services*:
 * rent (120460), the imputed rent of owner-occupied dwellings (120490,
 * "Owned dwellings' services") and other housing expenses such as brokerage
 * and contracts (120510). It is not the price of buying a flat, which the
 * separate dwelling price index (40010, see dwellings.ts) measures.
 * "Dwellings maintenance" (120520: electricity, gas, water, repairs) is a
 * neighbouring group, reported here as related.
 *
 * All of these series start in January 1983 and share the CPI's division by
 * 100 in January 1985, so changes across that month go through linkInSeries.
 */
import { continuousSeries, linkInSeries, round, type IndexPoint } from "./linkage.js";
import { addMonths, type YearMonth } from "./months.js";

export const HOUSING_CODE = 120450;
export const RENT_CODE = 120460;
export const OWNED_DWELLINGS_SERVICES_CODE = 120490;
export const OTHER_HOUSING_EXPENSES_CODE = 120510;
export const DWELLINGS_MAINTENANCE_CODE = 120520;

export interface HousingSeriesDef {
  code: number;
  name: string;
  name_he: string;
}

export const HOUSING_COMPONENTS: HousingSeriesDef[] = [
  { code: RENT_CODE, name: "Rent", name_he: "שכר דירה" },
  { code: OWNED_DWELLINGS_SERVICES_CODE, name: "Owned dwellings' services", name_he: "שירותי דיור בבעלות הדיירים" },
  { code: OTHER_HOUSING_EXPENSES_CODE, name: "Other housing expenses (brokerage, contract, insurance etc.)", name_he: "הוצאות דיור אחרות" },
];

export const HOUSING_RELATED: HousingSeriesDef[] = [
  { code: DWELLINGS_MAINTENANCE_CODE, name: "Dwellings maintenance", name_he: "תחזוקת הדירה" },
];

export const HOUSING_GROUP: HousingSeriesDef = { code: HOUSING_CODE, name: "Housing", name_he: "דיור" };

/** Headline CPI, the housing group, its components and dwellings maintenance. */
export const HOUSING_SERVICES_CODES = [
  120010,
  HOUSING_CODE,
  ...HOUSING_COMPONENTS.map((c) => c.code),
  ...HOUSING_RELATED.map((c) => c.code),
];

/** First month of the housing series. */
export const HOUSING_SERVICES_FROM: YearMonth = { year: 1983, month: 1 };

/** Observations fetched for the default call: the month, 12 months back and a margin. */
export const HOUSING_LAST = 14;

export interface HousingRow {
  code: number;
  name: string;
  name_he: string;
  value: number;
  base: string;
  /** Change vs the previous month, as published. */
  monthly_pct: number | null;
  /** Change vs the same month a year earlier, as published (computed from the values when CBS publishes none). */
  change_12m_pct: number | null;
  /** change_12m_pct minus the headline CPI's, in percentage points. */
  vs_cpi_12m_pp: number | null;
  /** Chain-linked change since the `since` month, when requested. */
  change_since_pct?: number | null;
  /** change_since_pct minus the headline CPI's change since the same month, in percentage points. */
  vs_cpi_since_pp?: number | null;
}

const sameMonth = (p: IndexPoint, ym: YearMonth) => p.year === ym.year && p.month === ym.month;

function changeBetween(points: IndexPoint[], from: IndexPoint, to: IndexPoint): number {
  return round((linkInSeries(points, from, to).ratio - 1) * 100, 2);
}

/** 12-month change of a series at `period`: published, else computed, else null. */
export function change12m(points: IndexPoint[], period: YearMonth): number | null {
  const point = points.find((p) => sameMonth(p, period));
  if (!point) return null;
  if (point.percent_change_yoy !== null) return point.percent_change_yoy;
  const ago = points.find((p) => sameMonth(p, addMonths(period, -12)));
  return ago ? round((linkInSeries(points, ago, point).ratio - 1) * 100, 1) : null;
}

/** Chain-linked change between two months, or null when either is missing. */
export function changeSince(points: IndexPoint[], since: YearMonth, period: YearMonth): number | null {
  const from = points.find((p) => sameMonth(p, since));
  const to = points.find((p) => sameMonth(p, period));
  return from && to ? changeBetween(points, from, to) : null;
}

const pp = (a: number | null, b: number | null) => (a === null || b === null ? null : round(a - b, 2));

export function housingRow(
  points: IndexPoint[],
  def: HousingSeriesDef,
  period: YearMonth,
  cpi12m: number | null,
  since?: { month: YearMonth; cpi_change_pct: number | null },
): HousingRow | null {
  const point = points.find((p) => sameMonth(p, period));
  if (!point) return null;
  const change12 = change12m(points, period);
  const row: HousingRow = {
    code: def.code,
    name: def.name,
    name_he: def.name_he,
    value: point.value,
    base: point.base,
    monthly_pct: point.percent_change,
    change_12m_pct: change12,
    vs_cpi_12m_pp: def.code === 120010 ? null : pp(change12, cpi12m),
  };
  if (since) {
    const change = changeSince(points, since.month, period);
    row.change_since_pct = change;
    row.vs_cpi_since_pp = def.code === 120010 ? null : pp(change, since.cpi_change_pct);
  }
  return row;
}

/** Rent 12-month change minus owned dwellings' services 12-month change: positive when rents rose faster than the imputed rent of owned dwellings. */
export function rentVsOwned(rent: HousingRow | null, owned: HousingRow | null): number | null {
  return rent && owned ? pp(rent.change_12m_pct, owned.change_12m_pct) : null;
}

/** Scale breaks (the January 1985 division by 100) inside a series, for the notes. */
export function scaleBreaks(points: IndexPoint[]): { period: string; factor: number }[] {
  try {
    return continuousSeries(points).scale_breaks;
  } catch {
    return [];
  }
}

