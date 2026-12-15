/**
 * The CBS dwelling price index (מדד מחירי דירות) and its district and
 * new-dwellings breakdowns.
 *
 * Unlike the CPI, the dwelling index is a two-month moving index: the value
 * the API labels month M compares transactions in M and M+1 with the
 * preceding two months, and it is published on the 15th of M+3 (the value
 * labelled August 2026 covers August–September 2026 and was published on
 * 15 November 2026). The three most recent values are provisional and are
 * revised as late transaction reports arrive. The API publishes the 12-month
 * change for the national and new-dwellings series but not for the districts,
 * so district 12-month changes are computed from the index values.
 */
import { link, round, type IndexPoint } from "./linkage.js";
import { addMonths, formatDate, formatMonth, monthIndex, type IsoDate, type YearMonth } from "./months.js";

export const DWELLINGS_CODE = 40010;
export const NEW_DWELLINGS_CODE = 70000;

export interface District {
  code: number;
  name: string;
  name_he: string;
}

/** The six districts, in the CBS order. Their series start in October 2017. */
export const DWELLING_DISTRICTS: District[] = [
  { code: 60000, name: "Jerusalem", name_he: "ירושלים" },
  { code: 60100, name: "North", name_he: "צפון" },
  { code: 60200, name: "Haifa", name_he: "חיפה" },
  { code: 60300, name: "Center", name_he: "מרכז" },
  { code: 60400, name: "Tel Aviv", name_he: "תל אביב" },
  { code: 60500, name: "South", name_he: "דרום" },
];

export const DWELLING_CODES = [DWELLINGS_CODE, NEW_DWELLINGS_CODE, ...DWELLING_DISTRICTS.map((d) => d.code)];

/** First month the API has for the national series and for the district / new-dwellings series. */
export const DWELLINGS_FROM: YearMonth = { year: 1994, month: 1 };
export const DISTRICTS_FROM: YearMonth = { year: 2017, month: 10 };

/**
 * The API answers HTTP 500 "Error: Price Data" for any request that includes
 * the new-dwellings series (70000) before November 2018, even though the
 * catalog lists it from October 2017, so it is never requested earlier.
 */
export const NEW_DWELLINGS_API_FROM: YearMonth = { year: 2018, month: 11 };

/** Number of most recent values CBS marks as provisional (ארעי). */
export const PROVISIONAL_PERIODS = 3;

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_HE = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

export function isDwellingCode(code: number): boolean {
  return DWELLING_CODES.includes(code);
}

export interface DwellingPeriod {
  /** The month label the API uses (the first month of the window). */
  period: string;
  /** The two transaction months the value covers. */
  covers: [string, string];
  label: string;
  label_he: string;
  published_on: string;
}

function windowLabel(a: YearMonth, b: YearMonth, names: string[]): string {
  return a.year === b.year ? `${names[a.month - 1]}–${names[b.month - 1]} ${a.year}` : `${names[a.month - 1]} ${a.year}–${names[b.month - 1]} ${b.year}`;
}

/** Publication date of the dwelling index labelled `ym`: the 15th of ym+3. */
export function dwellingPublicationDate(ym: YearMonth): string {
  return formatDate({ ...addMonths(ym, 3), day: 15 });
}

export function dwellingPeriod(ym: YearMonth): DwellingPeriod {
  const next = addMonths(ym, 1);
  return {
    period: formatMonth(ym),
    covers: [formatMonth(ym), formatMonth(next)],
    label: windowLabel(ym, next, MONTHS_EN),
    label_he: windowLabel(ym, next, MONTHS_HE),
    published_on: dwellingPublicationDate(ym),
  };
}

/**
 * Latest dwelling-index label published on `date`, by the same rule as the
 * known CPI (published on the 15th at 18:30): M-4 on days 1-15, M-3 from the 16th.
 */
export function latestDwellingPeriod(date: IsoDate): YearMonth {
  return addMonths(date, date.day <= 15 ? -4 : -3);
}

export interface DwellingRow {
  code: number;
  name: string;
  name_he: string;
  period: string;
  value: number;
  base: string;
  /** Change vs the previous (overlapping) two-month period, as published. */
  change_pct: number | null;
  /** Change vs the same period a year earlier. */
  change_12m_pct: number | null;
  /** "published" by CBS, or "computed" from the index values (districts). */
  change_12m_source: "published" | "computed" | null;
  /** Chain-linked change since the `since` period, when requested. */
  change_since_pct?: number | null;
  /** Compound annual rate of change_since_pct (spans of 12 months or more). */
  annualized_since_pct?: number | null;
}

export interface DwellingRowOptions {
  code: number;
  name: string;
  name_he: string;
  period: YearMonth;
  since?: YearMonth;
}

const pct = (from: IndexPoint, to: IndexPoint) => round((link(from, to).ratio - 1) * 100, 2);

/** One series at `period`, or null when the series has no value for it. Points must be monthly. */
export function dwellingRow(points: IndexPoint[], options: DwellingRowOptions): DwellingRow | null {
  const at = (ym: YearMonth) => points.find((p) => p.year === ym.year && p.month === ym.month);
  const point = at(options.period);
  if (!point) return null;
  const yearAgo = at(addMonths(options.period, -12));
  let change12: number | null = null;
  let source: DwellingRow["change_12m_source"] = null;
  if (point.percent_change_yoy !== null) {
    change12 = point.percent_change_yoy;
    source = "published";
  } else if (yearAgo) {
    change12 = round((link(yearAgo, point).ratio - 1) * 100, 1);
    source = "computed";
  }
  const row: DwellingRow = {
    code: options.code,
    name: options.name,
    name_he: options.name_he,
    period: point.period,
    value: point.value,
    base: point.base,
    change_pct: point.percent_change,
    change_12m_pct: change12,
    change_12m_source: source,
  };
  if (options.since) {
    const from = at(options.since);
    const months = monthIndex(options.period) - monthIndex(options.since);
    row.change_since_pct = from ? pct(from, point) : null;
    row.annualized_since_pct =
      from && months >= 12 ? round(((1 + (row.change_since_pct as number) / 100) ** (12 / months) - 1) * 100, 2) : null;
  }
  return row;
}
