import { annualChanges, BOI_TARGET_BAND, type AnnualChangeRow, type AnnualChangesSummary } from "./annual.js";
import { TtlCache } from "./cache.js";
import { buildCatalog, searchCatalog, type Catalog, type CatalogChapter, type RawTree, type SearchHit } from "./catalog.js";
import {
  DISTRICTS_FROM,
  DWELLING_CODES,
  DWELLING_DISTRICTS,
  DWELLINGS_CODE,
  DWELLINGS_FROM,
  dwellingPeriod,
  dwellingPublicationDate,
  dwellingRow,
  isDwellingCode,
  latestDwellingPeriod,
  NEW_DWELLINGS_API_FROM,
  NEW_DWELLINGS_CODE,
  PROVISIONAL_PERIODS,
  type DwellingPeriod,
  type DwellingRow,
} from "./dwellings.js";
import { CPI_CODE, CPI_CORE_CODES, CPI_GROUP_CODES, CPI_SUMMARY_CODES } from "./featured.js";
import {
  change12m,
  changeSince,
  HOUSING_COMPONENTS,
  HOUSING_GROUP,
  HOUSING_LAST,
  HOUSING_RELATED,
  HOUSING_SERVICES_CODES,
  HOUSING_SERVICES_FROM,
  housingRow,
  OWNED_DWELLINGS_SERVICES_CODE,
  RENT_CODE,
  rentVsOwned,
  scaleBreaks,
  type HousingRow,
} from "./housing.js";
import { MAX_REAL_VALUES, realValues, type RealValueRow, type RealValuesSummary } from "./real.js";
import { buildSchedule, MAX_SCHEDULE_PAYMENTS, paymentDates, type SchedulePayment, type ScheduleTotals } from "./schedule.js";
import { baseChanges, continuousSeries, link, linkAmount, linkInSeries, round, type BaseChange, type IndexPoint } from "./linkage.js";
import {
  addMonths,
  apiPeriod,
  calculatorDate,
  formatDate,
  formatMonth,
  israelToday,
  knownIndexMonth,
  monthIndex,
  monthsBetween,
  parseDate,
  parseMonth,
  publicationDate,
  type YearMonth,
} from "./months.js";
import { VERSION } from "../version.js";

export { VERSION };

export const DEFAULT_BASE_URL = "https://api.cbs.gov.il/index";
export const DEFAULT_USER_AGENT = `cbs-mcp/${VERSION} (+https://github.com/Shtibel1/cbs-mcp)`;
export const DEFAULT_TIMEOUT_MS = 20_000;
/** The CBS API drops a noticeable share of requests; transient failures are retried this many times. */
export const DEFAULT_RETRIES = 2;
export const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_CATALOG_CACHE_TTL_MS = 12 * 60 * 60_000;
export const DEFAULT_CACHE_MAX_ENTRIES = 256;
export const PAGE_SIZE = 1000;
export const HISTORY_MAX_POINTS = 360;
export const MAX_COMPARE_CODES = 12;
export const SOURCE = "Israel Central Bureau of Statistics (הלשכה המרכזית לסטטיסטיקה), api.cbs.gov.il";

export interface CbsClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  userAgent?: string;
  timeoutMs?: number;
  retries?: number;
  /** Delay before retry n is n * retryDelayMs. Default 500 ms. */
  retryDelayMs?: number;
  /** TTL for index data and calculator responses. 0 disables caching. Default 5 minutes. */
  cacheTtlMs?: number;
  /** TTL for the catalog trees. Default 12 hours (0 when caching is disabled). */
  catalogCacheTtlMs?: number;
  cacheMaxEntries?: number;
  /** Clock, for tests. */
  now?: () => Date;
}

export class CbsApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "CbsApiError";
  }
}

/* ----------------------------- raw API shapes ----------------------------- */

interface RawBase {
  baseDesc: string;
  value: number;
}
interface RawPrevBase extends RawBase {
  coeff: number;
}
interface RawDatum {
  year: number;
  month?: number;
  quarter?: number;
  percent: number | null;
  percentYear: number | null;
  currBase: RawBase;
  prevBase: RawPrevBase[] | null;
}
interface RawSeries {
  code: number;
  name: string | null;
  date: RawDatum[] | null;
}
interface RawPriceResponse {
  month: RawSeries[] | null;
  quarter: RawSeries[] | null;
  paging?: { current_page: number; last_page: number; total_items: number };
}
interface RawCalculator {
  request: { code: number; sum: number; from_date: string; to_date: string };
  answer: {
    from_value: number;
    to_value: number;
    base_year: string;
    from_index_date: string;
    from_index_value: number;
    to_index_date: string;
    to_index_value: number;
    chaining_coefficient: number;
    change_percent: number;
  };
}

/* ------------------------------ public shapes ----------------------------- */

export interface IndexSeries {
  code: number;
  name: string;
  frequency: "monthly" | "quarterly";
  /** Ascending by period. */
  points: IndexPoint[];
}

export interface SeriesQuery {
  start?: YearMonth;
  end?: YearMonth;
  last?: number;
  coefficients?: boolean;
  lang?: "en" | "he";
}

export interface LatestIndexResult {
  code: number;
  name: string;
  name_he: string | null;
  frequency: "monthly" | "quarterly";
  latest: IndexPoint & { published_on?: string };
  /** Most recent observations, newest last. */
  recent: IndexPoint[];
  change_over_window_pct: number | null;
  source: string;
}

export interface HistoryResult {
  code: number;
  name: string;
  frequency: "monthly" | "quarterly";
  start: string;
  end: string;
  count: number;
  first: IndexPoint | null;
  last: IndexPoint | null;
  /** Chain-linked change from first to last, percent (correct across base changes). */
  change_pct: number | null;
  /** Compound annual rate implied by change_pct. */
  annualized_pct: number | null;
  rebased_to: string;
  min: { period: string; value: number } | null;
  max: { period: string; value: number } | null;
  base_changes: BaseChange[];
  /** Rescalings without a base change that were repaired (e.g. the CPI's division by 100 in January 1985); omitted when none. */
  scale_breaks?: { period: string; factor: number }[];
  observations: (IndexPoint & { rebased_value: number })[];
  truncated: boolean;
  source: string;
}

export interface CompareRow {
  code: number;
  name: string;
  from: { period: string; value: number; base: string };
  to: { period: string; value: number; base: string };
  change_pct: number;
  annualized_pct: number | null;
}

export interface CompareResult {
  start: string;
  end: string;
  ranked: CompareRow[];
  missing: { code: number; reason: string }[];
  source: string;
}

export interface CpiSummaryRow {
  code: number;
  name: string;
  name_he: string;
  value: number;
  base: string;
  monthly_pct: number | null;
  yoy_pct: number | null;
}

export interface CpiSummaryResult {
  period: string;
  published_on: string;
  headline: CpiSummaryRow | null;
  /** Core-inflation measures (CPI excluding volatile or special components). */
  core: CpiSummaryRow[];
  /** Main consumption groups. */
  groups: CpiSummaryRow[];
  fastest_rising_yoy: CpiSummaryRow[];
  falling_yoy: CpiSummaryRow[];
  source: string;
}

export interface LinkedAmountResult {
  amount: number;
  code: number;
  name: string;
  /** "index_months" = actual index of the given months (מדד בגין); "dates" = index known on each date (המדד הידוע). */
  method: "index_months" | "dates";
  from: { period: string; value: number; base?: string; date?: string };
  to: { period: string; value: number; base?: string; date?: string };
  chaining_coefficient: number;
  factor: number;
  change_pct: number;
  linked_amount: number;
  difference: number;
  no_decrease: boolean;
  floor_applied: boolean;
  computed_by: string;
  source: string;
}

export interface AnnualChangesResult {
  code: number;
  name: string;
  name_he: string | null;
  frequency: "monthly" | "quarterly";
  start_year: number;
  end_year: number;
  /** What change_pct measures. */
  measure: string;
  years: AnnualChangeRow[];
  missing_years: number[];
  summary: AnnualChangesSummary;
  /** Bank of Israel inflation target range; only for the headline CPI. */
  target_band?: { low: number; high: number; since_year: number; note: string };
  source: string;
}

export interface LinkedScheduleResult {
  code: number;
  name: string;
  name_he: string | null;
  amount: number;
  /** The base index: the given base_month, or the index known on base_date. */
  base: { period: string; value: number; base: string; date?: string };
  interval_months: number;
  no_decrease: boolean;
  /** Latest published index month; payments known after it are estimated with it. */
  latest_published: { period: string; value: number; published_on: string };
  payments: SchedulePayment[];
  totals: ScheduleTotals;
  known_totals: ScheduleTotals;
  estimated_totals: ScheduleTotals;
  index_rule: string;
  source: string;
}

export interface RealChangeResult {
  code: number;
  name: string;
  name_he: string | null;
  /** Month whose prices real_amount is expressed in (default: the latest published index). */
  reference: { month: string; index_value: number; index_base: string };
  latest_published: { period: string; value: number; published_on: string };
  rows: RealValueRow[];
  summary: RealValuesSummary;
  scale_breaks: { period: string; factor: number }[];
  method: string;
  source: string;
}

export interface DwellingPricesResult {
  period: DwellingPeriod;
  /** True when `period` is one of the three most recent values, which CBS revises. */
  provisional: boolean;
  latest_published: DwellingPeriod;
  next_publication: DwellingPeriod;
  since?: DwellingPeriod;
  national: DwellingRow | null;
  new_dwellings: DwellingRow | null;
  /** Districts ranked by change_12m_pct, highest first (districts without one last). */
  districts: DwellingRow[];
  highest_12m: { name: string; change_12m_pct: number } | null;
  lowest_12m: { name: string; change_12m_pct: number } | null;
  missing: { code: number; name: string; reason: string }[];
  notes: string[];
  source: string;
}


export interface HousingServicesResult {
  period: string;
  published_on: string;
  latest_published: string;
  since?: string;
  /** Headline CPI, for comparison. */
  cpi: HousingRow | null;
  /** The CPI housing group (120450). */
  housing: HousingRow | null;
  /** Rent, owned dwellings' services and other housing expenses. */
  components: HousingRow[];
  /** Dwellings maintenance (electricity, gas, water, repairs), a neighbouring group. */
  related: HousingRow[];
  /** Rent 12-month change minus owned dwellings' services 12-month change, percentage points. */
  rent_minus_owned_12m_pp: number | null;
  /** Months in the fetched range where a series was rescaled without a base change (January 1985: /100). */
  scale_breaks: { period: string; factor: number }[];
  missing: { code: number; name: string; reason: string }[];
  notes: string[];
  source: string;
}

/* --------------------------------- client --------------------------------- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Publication date of a monthly index value (the dwelling indices lag two months more than the CPI). */
function publishedOn(code: number, ym: YearMonth): string {
  return isDwellingCode(code) ? dwellingPublicationDate(ym) : publicationDate(ym);
}

function toPoint(d: RawDatum, withPrev: boolean): IndexPoint {
  const quarterly = d.month === undefined && d.quarter !== undefined;
  const point: IndexPoint = {
    period: quarterly ? `${d.year}-Q${d.quarter}` : formatMonth({ year: d.year, month: d.month ?? 1 }),
    year: d.year,
    value: d.currBase.value,
    base: d.currBase.baseDesc,
    percent_change: d.percent ?? null,
    percent_change_yoy: d.percentYear ?? null,
  };
  if (quarterly) point.quarter = d.quarter;
  else point.month = d.month;
  if (withPrev && d.prevBase?.length) {
    point.prev_bases = d.prevBase.map((b) => ({ base: b.baseDesc, value: b.value, coefficient: b.coeff }));
  }
  return point;
}

function stripPrev(p: IndexPoint): IndexPoint {
  const { prev_bases: _ignored, ...rest } = p;
  return rest;
}

export class CbsClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly cacheTtlMs: number;
  private readonly catalogTtlMs: number;
  private readonly cache: TtlCache<unknown>;
  private readonly now: () => Date;

  constructor(options: CbsClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retries = Math.max(0, options.retries ?? DEFAULT_RETRIES);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 500);
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
    this.catalogTtlMs = this.cacheTtlMs === 0 ? 0 : Math.max(0, options.catalogCacheTtlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS);
    this.now = options.now ?? (() => new Date());
    this.cache = new TtlCache<unknown>(this.cacheTtlMs || this.catalogTtlMs, options.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES, () =>
      this.now().getTime(),
    );
  }

  clearCache(): void {
    this.cache.clear();
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  /** Build an API URL. `format=json&download=false` are always added. */
  url(path: string, params: Record<string, string | number | boolean | undefined>): string {
    const u = new URL(`${this.baseUrl}/${path.replace(/^\/+/, "")}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, String(v));
    u.searchParams.set("format", "json");
    u.searchParams.set("download", "false");
    return u.toString();
  }

  private getJson<T>(url: string, ttl = this.cacheTtlMs): Promise<T> {
    return this.cache.getOrCreate(url, () => this.fetchJson(url), ttl) as Promise<T>;
  }

  private async fetchJson(url: string): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) await sleep(this.retryDelayMs * attempt);
      try {
        return await this.fetchOnce(url);
      } catch (err) {
        lastError = err;
        if (err instanceof CbsApiError && !err.retryable) throw err;
      }
    }
    if (lastError instanceof CbsApiError) throw lastError;
    throw new CbsApiError(`CBS API request failed after ${this.retries + 1} attempts: ${(lastError as Error)?.message ?? lastError}`, undefined, true);
  }

  private async fetchOnce(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Accept: "application/json", "User-Agent": this.userAgent },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const e = err as Error;
      const reason = e?.name === "TimeoutError" ? `timed out after ${this.timeoutMs} ms` : e?.message ?? String(err);
      throw new CbsApiError(`CBS API unreachable (${reason})`, undefined, true);
    }
    const text = await res.text();
    if (!res.ok) {
      let message = text.slice(0, 200);
      try {
        message = (JSON.parse(text) as { Message?: string }).Message ?? message;
      } catch {
        /* not JSON */
      }
      // The calculator answers 500 "Error: Calculator Data" for invalid input; that is not transient.
      const validation = /calculator data/i.test(message);
      throw new CbsApiError(`CBS API HTTP ${res.status}: ${message}`, res.status, res.status >= 500 && !validation);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new CbsApiError("CBS API returned a non-JSON response", res.status, true);
    }
  }

  private today() {
    return israelToday(this.now());
  }

  /* ------------------------------- catalog ------------------------------- */

  async getCatalog(): Promise<Catalog> {
    const [en, he] = await Promise.all([
      this.getJson<RawTree>(this.url("catalog/tree", { lang: "en" }), this.catalogTtlMs),
      this.getJson<RawTree>(this.url("catalog/tree", { lang: "he" }), this.catalogTtlMs),
    ]);
    return buildCatalog(en, he);
  }

  async listChapters(): Promise<{ chapters: CatalogChapter[]; index_count: number; source: string }> {
    const catalog = await this.getCatalog();
    return { chapters: catalog.chapters, index_count: catalog.indices.length, source: SOURCE };
  }

  async searchIndices(query: string, options: { chapter?: string; limit?: number; include_inactive?: boolean } = {}) {
    const catalog = await this.getCatalog();
    if (options.chapter && !catalog.chapters.some((c) => c.id === options.chapter)) {
      throw new Error(`Unknown chapter "${options.chapter}". Valid: ${catalog.chapters.map((c) => c.id).join(", ")}`);
    }
    const results: SearchHit[] = searchCatalog(catalog, query, {
      chapter: options.chapter,
      limit: options.limit,
      includeInactive: options.include_inactive,
    });
    return { query, count: results.length, results, source: SOURCE };
  }

  /* -------------------------------- series ------------------------------- */

  /** Fetch one or more index series (follows paging). Throws if none of the codes has data. */
  async getSeries(codes: number[], query: SeriesQuery = {}): Promise<IndexSeries[]> {
    const params: Record<string, string | number | boolean | undefined> = {
      id: codes.join(","),
      lang: query.lang ?? "en",
      startPeriod: query.start ? apiPeriod(query.start) : undefined,
      endPeriod: query.end ? apiPeriod(query.end) : undefined,
      last: query.last,
      coef: query.coefficients ? true : undefined,
      PageSize: PAGE_SIZE,
    };
    const merged = new Map<string, IndexSeries>();
    for (let page = 1; ; page++) {
      const raw = await this.getJson<RawPriceResponse>(this.url("data/price", { ...params, Page: page > 1 ? page : undefined }));
      for (const [list, frequency] of [
        [raw.month, "monthly"],
        [raw.quarter, "quarterly"],
      ] as const) {
        for (const s of list ?? []) {
          const key = `${s.code}|${frequency}`;
          let series = merged.get(key);
          if (!series) {
            series = { code: s.code, name: (s.name ?? "").trim(), frequency, points: [] };
            merged.set(key, series);
          }
          for (const d of s.date ?? []) series.points.push(toPoint(d, Boolean(query.coefficients)));
        }
      }
      const paging = raw.paging;
      if (!paging || paging.last_page <= page) break;
      if (page >= 50) break;
    }
    // Prefer the monthly series of a code; fall back to quarterly when that is all CBS has.
    const out: IndexSeries[] = [];
    for (const code of codes) {
      const s = merged.get(`${code}|monthly`)?.points.length ? merged.get(`${code}|monthly`) : merged.get(`${code}|quarterly`);
      if (!s || s.points.length === 0) continue;
      s.points.sort((a, b) => a.year - b.year || (a.month ?? a.quarter ?? 0) - (b.month ?? b.quarter ?? 0));
      out.push(s);
    }
    return out;
  }

  private async nameHe(code: number): Promise<string | null> {
    try {
      return (await this.getCatalog()).byCode.get(code)?.name_he || null;
    } catch {
      return null;
    }
  }

  private async displayName(series: IndexSeries): Promise<string> {
    if (series.name) return series.name;
    try {
      return (await this.getCatalog()).byCode.get(series.code)?.name ?? `Index ${series.code}`;
    } catch {
      return `Index ${series.code}`;
    }
  }

  async getLatestIndex(code: number, periods = 13): Promise<LatestIndexResult> {
    const n = Math.max(1, Math.min(Math.floor(periods), 120));
    const [series] = await this.getSeries([code], { last: n, coefficients: true });
    if (!series) throw new Error(`No data for index code ${code}. Use search_indices to find a valid code.`);
    const pts = series.points;
    const latest = pts[pts.length - 1];
    const change = pts.length > 1 ? round((link(pts[0], latest).ratio - 1) * 100, 2) : null;
    const latestOut: IndexPoint & { published_on?: string } = stripPrev(latest);
    if (latest.month) latestOut.published_on = publishedOn(code, { year: latest.year, month: latest.month });
    return {
      code,
      name: await this.displayName(series),
      name_he: await this.nameHe(code),
      frequency: series.frequency,
      latest: latestOut,
      recent: pts.map(stripPrev),
      change_over_window_pct: change,
      source: SOURCE,
    };
  }

  async getHistory(code: number, start: string, end?: string): Promise<HistoryResult> {
    const from = parseMonth(start, "start_month");
    const to = end ? parseMonth(end, "end_month") : this.today();
    if (monthsBetween(from, to) < 0) throw new Error("start_month must not be after end_month");
    const [series] = await this.getSeries([code], { start: from, end: to, coefficients: true });
    if (!series) throw new Error(`No data for index code ${code} between ${formatMonth(from)} and ${formatMonth(to)}`);
    const pts = series.points;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const { base, values, scale_breaks } = continuousSeries(pts);
    let min = 0;
    let max = 0;
    values.forEach((v, i) => {
      if (v < values[min]) min = i;
      if (v > values[max]) max = i;
    });
    const ratio = values[values.length - 1] / values[0];
    const spanMonths = series.frequency === "monthly" ? monthsBetween(first as YearMonth, last as YearMonth) : (pts.length - 1) * 3;
    const observations = pts.map((p, i) => ({ ...stripPrev(p), rebased_value: round(values[i], 4) }));
    const truncated = observations.length > HISTORY_MAX_POINTS;
    return {
      code,
      name: await this.displayName(series),
      frequency: series.frequency,
      start: formatMonth(from),
      end: formatMonth(to),
      count: pts.length,
      first: stripPrev(first),
      last: stripPrev(last),
      change_pct: round((ratio - 1) * 100, 2),
      annualized_pct: spanMonths >= 12 ? round((ratio ** (12 / spanMonths) - 1) * 100, 2) : null,
      rebased_to: base,
      min: { period: pts[min].period, value: round(values[min], 4) },
      max: { period: pts[max].period, value: round(values[max], 4) },
      base_changes: baseChanges(pts),
      ...(scale_breaks.length ? { scale_breaks } : {}),
      observations: truncated ? observations.slice(-HISTORY_MAX_POINTS) : observations,
      truncated,
      source: SOURCE,
    };
  }

  async compareIndices(codes: number[], start: string, end?: string): Promise<CompareResult> {
    const unique = [...new Set(codes)];
    if (unique.length === 0) throw new Error("Pass at least one index code");
    if (unique.length > MAX_COMPARE_CODES) throw new Error(`Compare at most ${MAX_COMPARE_CODES} indices at once`);
    const from = parseMonth(start, "start_month");
    const to = end ? parseMonth(end, "end_month") : undefined;
    if (to && monthsBetween(from, to) <= 0) throw new Error("end_month must be after start_month");
    // The API has no point-in-time query, so fetch the range and use its endpoints.
    const series = await this.getSeries(unique, { start: from, end: to, coefficients: true });
    const ranked: CompareRow[] = [];
    const missing: { code: number; reason: string }[] = [];
    for (const code of unique) {
      const s = series.find((x) => x.code === code);
      if (!s) {
        missing.push({ code, reason: "no data in range (unknown or discontinued code)" });
        continue;
      }
      if (s.frequency !== "monthly") {
        missing.push({ code, reason: "quarterly series; use get_index_history" });
        continue;
      }
      const a = s.points.find((p) => p.period === formatMonth(from));
      const b = s.points[s.points.length - 1];
      if (!a) {
        missing.push({ code, reason: `no observation for ${formatMonth(from)}` });
        continue;
      }
      if (to && b.period !== formatMonth(to)) {
        missing.push({ code, reason: `no observation for ${formatMonth(to)} yet (latest ${b.period})` });
        continue;
      }
      const ratio = linkInSeries(s.points, a, b).ratio;
      const span = monthsBetween(a as YearMonth, b as YearMonth);
      ranked.push({
        code,
        name: await this.displayName(s),
        from: { period: a.period, value: a.value, base: a.base },
        to: { period: b.period, value: b.value, base: b.base },
        change_pct: round((ratio - 1) * 100, 2),
        annualized_pct: span >= 12 ? round((ratio ** (12 / span) - 1) * 100, 2) : null,
      });
    }
    ranked.sort((x, y) => y.change_pct - x.change_pct);
    return {
      start: formatMonth(from),
      end: to ? formatMonth(to) : (ranked[0]?.to.period ?? "latest"),
      ranked,
      missing,
      source: SOURCE,
    };
  }

  async getCpiSummary(): Promise<CpiSummaryResult> {
    const [series, catalog] = await Promise.all([
      this.getSeries(CPI_SUMMARY_CODES, { last: 1 }),
      this.getCatalog().catch(() => undefined),
    ]);
    let period = "";
    const rows: CpiSummaryRow[] = [];
    for (const code of CPI_SUMMARY_CODES) {
      const s = series.find((x) => x.code === code);
      if (!s) continue;
      const p = s.points[s.points.length - 1];
      if (code === CPI_CODE || !period) period = p.period;
      const entry = catalog?.byCode.get(code);
      rows.push({
        code,
        name: s.name || entry?.name || `Index ${code}`,
        name_he: entry?.name_he ?? "",
        value: p.value,
        base: p.base,
        monthly_pct: p.percent_change,
        yoy_pct: p.percent_change_yoy,
      });
    }
    const headline = rows.find((r) => r.code === CPI_CODE) ?? null;
    const groups = rows.filter((r) => CPI_GROUP_CODES.includes(r.code));
    const withYoy = groups.filter((r) => r.yoy_pct !== null) as (CpiSummaryRow & { yoy_pct: number })[];
    return {
      period,
      published_on: /^\d{4}-\d{2}$/.test(period) ? publicationDate(parseMonth(period)) : "",
      headline,
      core: rows.filter((r) => CPI_CORE_CODES.includes(r.code)),
      groups,
      fastest_rising_yoy: [...withYoy].sort((a, b) => b.yoy_pct - a.yoy_pct).slice(0, 3),
      falling_yoy: withYoy.filter((r) => r.yoy_pct < 0).sort((a, b) => a.yoy_pct - b.yoy_pct),
      source: SOURCE,
    };
  }

  /* ---------------------------- annual changes --------------------------- */

  /**
   * Year-by-year change of an index: December-over-December (Q4-over-Q4 for
   * quarterly series), annual-average change and year-to-date for the current
   * year, chain-linked across base changes. For the headline CPI each year is
   * also checked against the Bank of Israel 1-3% target range.
   */
  async getAnnualChanges(code: number, startYear?: number, endYear?: number): Promise<AnnualChangesResult> {
    const today = this.today();
    const end = endYear ?? today.year;
    const start = startYear ?? end - 9;
    for (const [what, y] of [["start_year", start], ["end_year", end]] as const) {
      if (!Number.isInteger(y) || y < 1951 || y > today.year) throw new Error(`${what} must be a year between 1951 and ${today.year}`);
    }
    if (start > end) throw new Error("start_year must not be after end_year");
    // The year before start_year is needed as the base of the first year.
    const [series] = await this.getSeries([code], {
      start: { year: start - 1, month: 1 },
      end: { year: end, month: 12 },
      coefficients: true,
    });
    if (!series) throw new Error(`No data for index code ${code} between ${start - 1} and ${end}. Use search_indices to find a valid code.`);
    const isCpi = code === CPI_CODE;
    const table = annualChanges(series.points, series.frequency, start, end, isCpi ? BOI_TARGET_BAND : undefined);
    const yearEnd = series.frequency === "monthly" ? "December" : "Q4";
    const result: AnnualChangesResult = {
      code,
      name: await this.displayName(series),
      name_he: await this.nameHe(code),
      frequency: series.frequency,
      start_year: start,
      end_year: end,
      measure: `${yearEnd} over previous ${yearEnd} (year-to-date through the latest period for an incomplete year), chain-linked across base changes`,
      ...table,
      source: SOURCE,
    };
    if (isCpi) {
      result.target_band = {
        ...BOI_TARGET_BAND,
        note: "Bank of Israel target: annual CPI inflation of 1%-3% (since 2003). within_target is judged on the published 12-month rate of each complete year (change_pct when CBS published none).",
      };
    }
    return result;
  }

  /* ------------------------------ calculator ----------------------------- */

  /**
   * Index-link an amount (הצמדה למדד).
   * - from_month/to_month: actual index of those months (מדד בגין), computed
   *   locally from the published series with chaining coefficients. Works in
   *   both directions.
   * - from_date/to_date: index known on each date (המדד הידוע), via the
   *   official CBS calculator.
   */
  async calculateLinkedAmount(input: {
    amount: number;
    code?: number;
    from_month?: string;
    to_month?: string;
    from_date?: string;
    to_date?: string;
    no_decrease?: boolean;
  }): Promise<LinkedAmountResult> {
    const code = input.code ?? CPI_CODE;
    const noDecrease = Boolean(input.no_decrease);
    if (!Number.isFinite(input.amount)) throw new Error("amount must be a finite number");
    const byMonths = input.from_month !== undefined;
    const byDates = input.from_date !== undefined;
    if (byMonths === byDates) throw new Error("Pass either from_month (YYYY-MM) or from_date (YYYY-MM-DD), not both");
    if (byMonths && input.to_date) throw new Error("Use to_month together with from_month");
    if (byDates && input.to_month) throw new Error("Use to_date together with from_date");

    if (byDates) return this.linkByDates(code, input.amount, input.from_date!, input.to_date, noDecrease);

    const from = parseMonth(input.from_month!, "from_month");
    const to = input.to_month ? parseMonth(input.to_month, "to_month") : undefined;
    const lo = to && monthsBetween(to, from) > 0 ? to : from;
    const hi = to && monthsBetween(to, from) > 0 ? from : to;
    const [series] = await this.getSeries([code], { start: lo, end: hi, coefficients: true });
    if (!series || series.frequency !== "monthly") {
      throw new Error(`No monthly data for index code ${code} from ${formatMonth(lo)}${hi ? ` to ${formatMonth(hi)}` : ""}`);
    }
    const a = series.points.find((p) => p.period === formatMonth(from));
    const b = to ? series.points.find((p) => p.period === formatMonth(to)) : series.points[series.points.length - 1];
    const latest = series.points[series.points.length - 1].period;
    if (!a) throw new Error(`Index ${code} has no published value for ${formatMonth(from)} (latest available: ${latest})`);
    if (!b) throw new Error(`Index ${code} has no published value for ${formatMonth(to!)} yet (latest available: ${latest})`);
    const l = linkInSeries(series.points, a, b);
    const { result, floor_applied } = linkAmount(input.amount, l.ratio, noDecrease);
    return {
      amount: input.amount,
      code,
      name: await this.displayName(series),
      method: "index_months",
      from: { period: a.period, value: a.value, base: a.base },
      to: { period: b.period, value: b.value, base: b.base },
      chaining_coefficient: round(l.chaining_coefficient, 6),
      factor: round(l.ratio, 6),
      change_pct: round((l.ratio - 1) * 100, 3),
      linked_amount: round(result, 2),
      difference: round(result - input.amount, 2),
      no_decrease: noDecrease,
      floor_applied,
      computed_by: "cbs-mcp (published index values linked with CBS chaining coefficients)",
      source: SOURCE,
    };
  }

  private async linkByDates(code: number, amount: number, fromDate: string, toDate: string | undefined, noDecrease: boolean): Promise<LinkedAmountResult> {
    const today = this.today();
    const from = parseDate(fromDate, "from_date");
    const to = toDate ? parseDate(toDate, "to_date") : today;
    if (formatDate(to) > formatDate(today)) throw new Error("to_date cannot be in the future (the index for it is not known yet)");
    if (formatDate(from) >= formatDate(to)) {
      throw new Error("from_date must be before to_date (to deflate an amount use from_month/to_month instead)");
    }
    const url = this.url(`data/calculator/${code}`, {
      value: amount,
      date: calculatorDate(from),
      toDate: calculatorDate(to),
      lang: "en",
    });
    let raw: RawCalculator;
    try {
      raw = await this.getJson<RawCalculator>(url);
    } catch (err) {
      if (err instanceof CbsApiError && err.status === 500 && !err.retryable) {
        throw new Error(
          `The CBS calculator rejected this request (index ${code}, ${formatDate(from)} -> ${formatDate(to)}). Check the code with search_indices; the index may not cover these dates.`,
        );
      }
      throw err;
    }
    const ans = raw.answer;
    const ratio = ans.to_value / ans.from_value;
    // Recompute the exact factor from the published values when possible (the calculator rounds to agorot).
    const exact = (ans.to_index_value * ans.chaining_coefficient) / ans.from_index_value;
    const factor = Number.isFinite(ratio) && amount !== 0 ? ratio : exact;
    const floor = noDecrease && factor < 1;
    const result = floor ? amount : ans.to_value;
    const name = (await this.getCatalog().catch(() => undefined))?.byCode.get(code)?.name ?? `Index ${code}`;
    const period = (s: string) => s.split("/").map((x) => {
      const [y, m] = x.split("-");
      return `${y}-${m.padStart(2, "0")}`;
    }).join("/");
    return {
      amount,
      code,
      name,
      method: "dates",
      from: { period: period(ans.from_index_date), value: ans.from_index_value, base: ans.base_year, date: formatDate(from) },
      // The calculator reports the base of the "from" index only; the "to" value is on the index's current base.
      to: { period: period(ans.to_index_date), value: ans.to_index_value, date: formatDate(to) },
      chaining_coefficient: ans.chaining_coefficient,
      factor: round(factor, 6),
      change_pct: ans.change_percent,
      linked_amount: round(result, 2),
      difference: round(result - amount, 2),
      no_decrease: noDecrease,
      floor_applied: floor,
      computed_by: "official CBS index calculator (known index on each date)",
      source: SOURCE,
    };
  }

  /* --------------------------- payment schedules -------------------------- */

  /**
   * Linked-payment schedule (לוח תשלומים צמוד): `payments` payments of `amount`
   * every `interval_months` from `start_date`, each linked from the base index
   * (base_month, or the index known on base_date) to the index known on its
   * payment date. Payments whose index is not published yet are estimated with
   * the latest index. One API request.
   */
  async calculateLinkedSchedule(input: {
    amount: number;
    code?: number;
    base_month?: string;
    base_date?: string;
    start_date: string;
    payments: number;
    interval_months?: number;
    no_decrease?: boolean;
  }): Promise<LinkedScheduleResult> {
    const code = input.code ?? CPI_CODE;
    const interval = input.interval_months ?? 1;
    const noDecrease = Boolean(input.no_decrease);
    if (!Number.isFinite(input.amount)) throw new Error("amount must be a finite number");
    if (!Number.isInteger(input.payments) || input.payments < 1 || input.payments > MAX_SCHEDULE_PAYMENTS) {
      throw new Error(`payments must be a whole number between 1 and ${MAX_SCHEDULE_PAYMENTS}`);
    }
    if (!Number.isInteger(interval) || interval < 1 || interval > 12) throw new Error("interval_months must be a whole number between 1 and 12");
    if ((input.base_month === undefined) === (input.base_date === undefined)) {
      throw new Error("Pass either base_month (YYYY-MM, the base index month) or base_date (YYYY-MM-DD, e.g. the contract date: the index known on it is the base), not both");
    }
    const baseDate = input.base_date !== undefined ? parseDate(input.base_date, "base_date") : undefined;
    const base = baseDate ? knownIndexMonth(baseDate) : parseMonth(input.base_month!, "base_month");
    const start = parseDate(input.start_date, "start_date");
    const dates = paymentDates(start, input.payments, interval);
    const firstKnown = knownIndexMonth(dates[0]);
    const from = monthIndex(firstKnown) < monthIndex(base) ? firstKnown : base;
    if (monthIndex(base) >= monthIndex(this.today())) {
      throw new Error(`The base index month ${formatMonth(base)} is not published yet (the index for a month is published on the 15th of the next month; it cannot be in the future)`);
    }

    const [series] = await this.getSeries([code], { start: from, coefficients: true });
    if (!series) throw new Error(`No data for index code ${code} since ${formatMonth(from)}. Use search_indices to find a valid code.`);
    if (series.frequency !== "monthly") {
      throw new Error(`Index ${code} is published quarterly; linked schedules need a monthly index (e.g. 120010 CPI or 200010 residential building inputs)`);
    }
    const latest = series.points[series.points.length - 1];
    if (!series.points.some((p) => p.period === formatMonth(base))) {
      throw new Error(`Index ${code} has no published value for the base month ${formatMonth(base)} (latest available: ${latest.period})`);
    }
    const table = buildSchedule(series.points, base, dates, input.amount, noDecrease);
    const basePoint = series.points.find((p) => p.period === formatMonth(base))!;
    return {
      code,
      name: await this.displayName(series),
      name_he: await this.nameHe(code),
      amount: input.amount,
      base: { period: basePoint.period, value: basePoint.value, base: basePoint.base, ...(baseDate ? { date: formatDate(baseDate) } : {}) },
      interval_months: interval,
      no_decrease: noDecrease,
      latest_published: {
        period: latest.period,
        value: latest.value,
        published_on: publishedOn(code, { year: latest.year, month: latest.month ?? 1 }),
      },
      ...table,
      index_rule:
        "Each payment is linked to the index known on its payment date (המדד הידוע: month M is known from the 16th of M+1), chain-linked across base changes. Payments whose index is not published yet are estimated with the latest published index.",
      source: SOURCE,
    };
  }

  /* ------------------------------ real change ---------------------------- */

  /**
   * Real vs nominal change (שינוי ריאלי): deflate amounts observed in different
   * months (salary, rent, a price) by an index, express them in prices of one
   * reference month and report whether they kept up with inflation. One API request.
   */
  async calculateRealChange(input: {
    values: { month: string; amount: number; label?: string }[];
    code?: number;
    in_prices_of?: string;
  }): Promise<RealChangeResult> {
    const code = input.code ?? CPI_CODE;
    if (!Array.isArray(input.values) || input.values.length < 2 || input.values.length > MAX_REAL_VALUES) {
      throw new Error(`values must list between 2 and ${MAX_REAL_VALUES} {month, amount} pairs`);
    }
    const inputs = input.values.map((v, i) => ({
      month: parseMonth(v.month, `values[${i}].month`),
      amount: v.amount,
      ...(v.label ? { label: v.label } : {}),
    }));
    const reference = input.in_prices_of !== undefined ? parseMonth(input.in_prices_of, "in_prices_of") : undefined;
    const today = this.today();
    for (const ym of [...inputs.map((v) => v.month), ...(reference ? [reference] : [])]) {
      if (monthIndex(ym) >= monthIndex(today)) {
        throw new Error(`${formatMonth(ym)} is not published yet (the index for a month is published on the 15th of the next month)`);
      }
    }
    const from = [...inputs.map((v) => v.month), ...(reference ? [reference] : [])].reduce((a, b) => (monthIndex(b) < monthIndex(a) ? b : a));
    const [series] = await this.getSeries([code], { start: from, coefficients: true });
    if (!series) throw new Error(`No data for index code ${code} since ${formatMonth(from)}. Use search_indices to find a valid code.`);
    if (series.frequency !== "monthly") {
      throw new Error(`Index ${code} is published quarterly; real-change comparisons need a monthly index (e.g. 120010 CPI)`);
    }
    const latest = series.points[series.points.length - 1];
    const latestMonth = { year: latest.year, month: latest.month ?? 1 };
    const table = realValues(series.points, inputs, reference ?? latestMonth);
    return {
      code,
      name: await this.displayName(series),
      name_he: await this.nameHe(code),
      reference: table.reference,
      latest_published: { period: latest.period, value: latest.value, published_on: publishedOn(code, latestMonth) },
      rows: table.rows,
      summary: table.summary,
      scale_breaks: table.scale_breaks,
      method:
        "real_amount = amount × index(reference month) / index(month), with the actual index of each month (מדד בגין), chain-linked across base changes. real_change_pct = (1 + nominal change) / (1 + inflation) − 1.",
      source: SOURCE,
    };
  }

  /* ---------------------------- dwelling prices --------------------------- */

  /**
   * The dwelling price index (מדד מחירי דירות) for one two-month period: the
   * national index, new dwellings and the six districts with the change vs the
   * previous period, the 12-month change (computed for districts, which CBS
   * publishes without it) and optionally the chain-linked change since an
   * earlier period. One API request.
   */
  async getDwellingPrices(input: { period?: string; since?: string } = {}): Promise<DwellingPricesResult> {
    const today = this.today();
    const expectedLatest = latestDwellingPeriod(today);
    const requested = input.period ? parseMonth(input.period, "period") : undefined;
    const since = input.since ? parseMonth(input.since, "since") : undefined;
    for (const [what, ym] of [["period", requested], ["since", since]] as const) {
      if (!ym) continue;
      if (monthIndex(ym) < monthIndex(DWELLINGS_FROM)) throw new Error(`${what} must be ${formatMonth(DWELLINGS_FROM)} or later (the dwelling index starts in 1994)`);
      if (monthIndex(ym) > monthIndex(expectedLatest)) {
        const p = dwellingPeriod(ym);
        throw new Error(
          `The dwelling index for ${p.label} (${p.period}) is not published yet: it is due on ${p.published_on}. The latest is ${formatMonth(expectedLatest)} (${dwellingPeriod(expectedLatest).label}).`,
        );
      }
    }
    if (requested && since && monthIndex(since) >= monthIndex(requested)) throw new Error("since must be before period");
    const anchor = requested ?? expectedLatest;
    // Fetch to the latest value (no end) so the provisional flag uses the real latest period.
    const starts = [addMonths(anchor, -13), ...(since ? [since] : [])];
    const start = starts.reduce((a, b) => (monthIndex(b) < monthIndex(a) ? b : a));
    // The new-dwellings series breaks the whole request before NEW_DWELLINGS_API_FROM; fetch it apart then.
    const splitNew = monthIndex(start) < monthIndex(NEW_DWELLINGS_API_FROM);
    const [series, newSeries] = await Promise.all([
      this.getSeries(splitNew ? DWELLING_CODES.filter((c) => c !== NEW_DWELLINGS_CODE) : DWELLING_CODES, { start, coefficients: true }),
      splitNew && monthIndex(anchor) >= monthIndex(NEW_DWELLINGS_API_FROM)
        ? this.getSeries([NEW_DWELLINGS_CODE], { start: NEW_DWELLINGS_API_FROM, coefficients: true })
        : Promise.resolve([] as IndexSeries[]),
    ]);
    series.push(...newSeries);
    const byCode = new Map(series.map((s) => [s.code, s]));
    const national = byCode.get(DWELLINGS_CODE);
    if (!national) throw new Error(`No dwelling-index data since ${formatMonth(start)}`);
    const lastPoint = national.points[national.points.length - 1];
    const latest: YearMonth = { year: lastPoint.year, month: lastPoint.month ?? 1 };
    const period = requested ?? latest;
    if (monthIndex(period) > monthIndex(latest)) {
      throw new Error(`The latest published dwelling index is ${formatMonth(latest)} (${dwellingPeriod(latest).label}); ${formatMonth(period)} is not available yet`);
    }
    const catalog = await this.getCatalog().catch(() => undefined);
    const availableFrom = (code: number) =>
      code === DWELLINGS_CODE ? DWELLINGS_FROM : code === NEW_DWELLINGS_CODE ? NEW_DWELLINGS_API_FROM : DISTRICTS_FROM;
    const missing: DwellingPricesResult["missing"] = [];
    const row = (code: number, name: string, name_he: string) => {
      const s = byCode.get(code);
      const r = s ? dwellingRow(s.points, { code, name, name_he, period, since }) : null;
      if (!r) {
        const from = availableFrom(code);
        const early = monthIndex(period) < monthIndex(from);
        missing.push({ code, name, reason: early ? `available from ${formatMonth(from)}` : `no value for ${formatMonth(period)}` });
      } else if (since && r.change_since_pct === null) {
        const from = availableFrom(code);
        const early = monthIndex(since) < monthIndex(from);
        missing.push({ code, name, reason: `no value for since=${formatMonth(since)}${early ? ` (available from ${formatMonth(from)})` : ""}` });
      }
      return r;
    };
    const nationalRow = row(DWELLINGS_CODE, "Prices of dwellings", catalog?.byCode.get(DWELLINGS_CODE)?.name_he || "מחירי דירות");
    const newRow = row(NEW_DWELLINGS_CODE, "New dwellings", catalog?.byCode.get(NEW_DWELLINGS_CODE)?.name_he || "מדד מחירי דירות חדשות");
    const districts = DWELLING_DISTRICTS.map((d) => row(d.code, d.name, d.name_he)).filter((r): r is DwellingRow => r !== null);
    districts.sort((a, b) => (b.change_12m_pct ?? -Infinity) - (a.change_12m_pct ?? -Infinity));
    const ranked = districts.filter((d) => d.change_12m_pct !== null);
    const pick = (d: DwellingRow | undefined) => (d ? { name: d.name, change_12m_pct: d.change_12m_pct as number } : null);
    return {
      period: dwellingPeriod(period),
      provisional: monthIndex(latest) - monthIndex(period) < PROVISIONAL_PERIODS,
      latest_published: dwellingPeriod(latest),
      next_publication: dwellingPeriod(addMonths(latest, 1)),
      ...(since ? { since: dwellingPeriod(since) } : {}),
      national: nationalRow,
      new_dwellings: newRow,
      districts,
      highest_12m: pick(ranked[0]),
      lowest_12m: pick(ranked[ranked.length - 1]),
      missing,
      notes: [
        "Two-month moving index: the value labelled month M covers transactions in M and M+1 and is published on the 15th of M+3.",
        `The ${PROVISIONAL_PERIODS} most recent values are provisional and are revised as late transactions are reported; CBS advises against linking contracts to a provisional value.`,
        "change_pct compares with the previous label (an overlapping two-month window), as published. District 12-month changes are computed from the index values, since CBS publishes none for districts, and may differ by 0.1 point from the press release.",
        "The index measures owner-occupied dwelling transactions (new and second-hand) at constant quality; it is not an average price.",
      ],
      source: SOURCE,
    };
  }

  /* --------------------------- housing services --------------------------- */

  /**
   * Rent and housing services inside the CPI for one month: the housing group
   * (120450), rent (120460), owned dwellings' services (120490) and other
   * housing expenses (120510), plus dwellings maintenance (120520), each with
   * its monthly and 12-month change and the gap to the headline CPI, and
   * optionally the chain-linked change since an earlier month. One API request.
   */
  async getHousingServices(input: { month?: string; since?: string } = {}): Promise<HousingServicesResult> {
    const requested = input.month ? parseMonth(input.month, "month") : undefined;
    const since = input.since ? parseMonth(input.since, "since") : undefined;
    for (const [what, ym] of [["month", requested], ["since", since]] as const) {
      if (ym && monthIndex(ym) < monthIndex(HOUSING_SERVICES_FROM)) {
        throw new Error(`${what} must be ${formatMonth(HOUSING_SERVICES_FROM)} or later (the CPI housing series start in January 1983)`);
      }
    }
    if (requested && since && monthIndex(since) >= monthIndex(requested)) throw new Error("since must be before month");
    let series: IndexSeries[];
    if (!requested && !since) {
      series = await this.getSeries(HOUSING_SERVICES_CODES, { last: HOUSING_LAST, coefficients: true });
    } else {
      // Twelve months before the requested month covers a computed 12-month change; without a
      // requested month the latest value is fetched anyway, and its published 12-month change is used.
      const starts = [...(requested ? [addMonths(requested, -12)] : []), ...(since ? [since] : [])];
      const start = starts.reduce((a, b) => (monthIndex(b) < monthIndex(a) ? b : a));
      series = await this.getSeries(HOUSING_SERVICES_CODES, {
        start: monthIndex(start) < monthIndex(HOUSING_SERVICES_FROM) ? HOUSING_SERVICES_FROM : start,
        coefficients: true,
      });
    }
    const byCode = new Map(series.map((s) => [s.code, s]));
    const cpiSeries = byCode.get(CPI_CODE);
    if (!cpiSeries || cpiSeries.points.length === 0) throw new Error("No CPI data returned by the CBS API");
    const lastPoint = cpiSeries.points[cpiSeries.points.length - 1];
    const latest: YearMonth = { year: lastPoint.year, month: lastPoint.month ?? 1 };
    const period = requested ?? latest;
    if (monthIndex(period) > monthIndex(latest)) {
      throw new Error(`The latest published CPI is for ${formatMonth(latest)}; ${formatMonth(period)} is not available yet`);
    }
    if (since && monthIndex(since) >= monthIndex(period)) throw new Error("since must be before month");
    const catalog = await this.getCatalog().catch(() => undefined);
    const cpiPoints = cpiSeries.points;
    const cpi12 = change12m(cpiPoints, period);
    const cpiSince = since ? changeSince(cpiPoints, since, period) : null;
    const sinceOpt = since ? { month: since, cpi_change_pct: cpiSince } : undefined;
    const missing: HousingServicesResult["missing"] = [];
    const row = (def: { code: number; name: string; name_he: string }) => {
      const name_he = catalog?.byCode.get(def.code)?.name_he || def.name_he;
      const s = byCode.get(def.code);
      const r = s ? housingRow(s.points, { ...def, name_he }, period, cpi12, sinceOpt) : null;
      if (!r) missing.push({ code: def.code, name: def.name, reason: `no value for ${formatMonth(period)}` });
      else if (since && r.change_since_pct === null) missing.push({ code: def.code, name: def.name, reason: `no value for since=${formatMonth(since)}` });
      return r;
    };
    const cpi = row({ code: CPI_CODE, name: "Consumer Price Index - General", name_he: "מדד המחירים לצרכן - כללי" });
    const housing = row(HOUSING_GROUP);
    const components = HOUSING_COMPONENTS.map(row).filter((r): r is HousingRow => r !== null);
    const related = HOUSING_RELATED.map(row).filter((r): r is HousingRow => r !== null);
    const breaks = scaleBreaks(cpiPoints).filter((b) => !since || b.period > formatMonth(since));
    return {
      period: formatMonth(period),
      published_on: publicationDate(period),
      latest_published: formatMonth(latest),
      ...(since ? { since: formatMonth(since) } : {}),
      cpi,
      housing,
      components,
      related,
      rent_minus_owned_12m_pp: rentVsOwned(
        components.find((c) => c.code === RENT_CODE) ?? null,
        components.find((c) => c.code === OWNED_DWELLINGS_SERVICES_CODE) ?? null,
      ),
      scale_breaks: breaks,
      missing,
      notes: [
        "CPI housing measures housing services: rent, the imputed rent of owner-occupied dwellings (owned dwellings' services) and other housing expenses. It is not the price of buying a flat; use get_dwelling_prices for that.",
        "vs_cpi_12m_pp is the series' 12-month change minus the headline CPI's, in percentage points. Component weights are not published by the API, so contributions to headline inflation are not computed.",
        "Changes are chain-linked across base changes and the January 1985 division by 100.",
      ],
      source: SOURCE,
    };
  }
}
