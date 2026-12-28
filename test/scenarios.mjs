// Shared between scripts/record-fixtures.mjs (live) and the tests (replay):
// every request the tests make was recorded from the real API by these calls.

/** Stable fixture key for a CBS URL: path + sorted query string. */
export function fixtureKey(url) {
  const u = new URL(String(url));
  const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return `${u.pathname}?${new URLSearchParams(params).toString()}`;
}

export const SCENARIOS = {
  /** Fixtures were recorded on Sunday 2026-11-22 (Israel); the latest CPI is October 2026. */
  now: "2026-11-22T08:00:00Z",
  cases: [
    { name: "listChapters", run: (c) => c.listChapters(), summarize: (o) => ({ index_count: o.index_count, chapters: o.chapters.map((x) => `${x.id} ${x.name} | ${x.name_he}`) }) },
    { name: "search rent (he)", run: (c) => c.searchIndices("שכר דירה", { limit: 5 }), summarize: (o) => o.results.map((r) => `${r.code} ${r.name} | ${r.name_he}`) },
    { name: "search electricity", run: (c) => c.searchIndices("electricity", { limit: 5 }), summarize: (o) => o.results.map((r) => `${r.code} ${r.name} | ${r.name_he}`) },
    { name: "search cpi", run: (c) => c.searchIndices("cpi", { limit: 3 }), summarize: (o) => o.results.map((r) => `${r.code} ${r.name}`) },
    { name: "latest CPI", run: (c) => c.getLatestIndex(120010, 13), summarize: (o) => ({ latest: o.latest, n: o.recent.length, change: o.change_over_window_pct, he: o.name_he }) },
    { name: "latest new dwellings", run: (c) => c.getLatestIndex(70000, 3), summarize: (o) => ({ name: o.name, latest: o.latest }) },
    { name: "latest unknown code", expectError: true, run: (c) => c.getLatestIndex(999999, 1) },
    { name: "CPI history 2023-01..2026-10", run: (c) => c.getHistory(120010, "2023-01", "2026-10"), summarize: (o) => ({ ...o, observations: o.observations.slice(22, 26) }) },
    { name: "dwellings history", run: (c) => c.getHistory(40010, "2025-01", "2026-08"), summarize: (o) => ({ ...o, observations: o.observations.slice(-2) }) },
    { name: "compare CPI groups 2025-10..2026-10", run: (c) => c.compareIndices([120010, 120030, 110045, 110050, 120450, 121320, 121230, 120850], "2025-10", "2026-10"), summarize: (o) => ({ ranked: o.ranked.map((r) => `${r.code} ${r.name}: ${r.change_pct}%`), missing: o.missing }) },
    { name: "compare CPI + 10 groups (server default)", run: (c) => c.compareIndices([120010, 110050, 120040, 120450, 120520, 120660, 120850, 121230, 121050, 121320, 121430], "2025-10", "2026-10"), summarize: (o) => ({ ranked: o.ranked.map((r) => `${r.code} ${r.name}: ${r.change_pct}%`), missing: o.missing }) },
    { name: "CPI summary", run: (c) => c.getCpiSummary() },
    { name: "link by months 2019-11 -> 2025-11", run: (c) => c.calculateLinkedAmount({ amount: 100, from_month: "2019-11", to_month: "2025-11" }) },
    { name: "link by months backwards", run: (c) => c.calculateLinkedAmount({ amount: 117.25, from_month: "2025-11", to_month: "2019-11" }) },
    { name: "link by dates 2020-01-01 -> 2026-01-01", run: (c) => c.calculateLinkedAmount({ amount: 100, from_date: "2020-01-01", to_date: "2026-01-01" }) },
    { name: "building inputs by dates", run: (c) => c.calculateLinkedAmount({ amount: 1_000_000, code: 200010, from_date: "2023-06-01", to_date: "2026-11-01" }) },
    { name: "no_decrease floor", run: (c) => c.calculateLinkedAmount({ amount: 5000, from_month: "2026-08", to_month: "2026-10", no_decrease: true }) },
    { name: "link to latest month", run: (c) => c.calculateLinkedAmount({ amount: 5000, from_month: "2024-12" }) },
    { name: "annual CPI, last 10 years (default)", run: (c) => c.getAnnualChanges(120010) },
    { name: "annual CPI 2000-2006 (old bases)", run: (c) => c.getAnnualChanges(120010, 2000, 2006) },
    { name: "annual home prices 2020-2025", run: (c) => c.getAnnualChanges(40010, 2020, 2025) },
    { name: "annual quarterly services index", run: (c) => c.getAnnualChanges(194160, 2023, 2026) },
    { name: "annual CPI 1983-1987 (1985 rescale)", run: (c) => c.getAnnualChanges(120010, 1983, 1987) },
    { name: "CPI history across the 1985 rescale", run: (c) => c.getHistory(120010, "1984-06", "1986-06"), summarize: (o) => ({ ...o, observations: o.observations.slice(5, 9) }) },
    { name: "link by months across the 1985 rescale", run: (c) => c.calculateLinkedAmount({ amount: 100, from_month: "1984-12", to_month: "1985-12" }) },
    { name: "annual unknown code", expectError: true, run: (c) => c.getAnnualChanges(999999, 2024, 2025) },
    { name: "rent schedule: 24 monthly payments from a 2025-06-10 contract", run: (c) => c.calculateLinkedSchedule({ amount: 6000, base_date: "2025-06-10", start_date: "2025-07-01", payments: 24 }), summarize: (o) => ({ base: o.base, latest: o.latest_published, first: o.payments.slice(0, 2), last: o.payments.slice(-2), totals: o.totals, known: o.known_totals, estimated: o.estimated_totals }) },
    { name: "quarterly schedule from 2020-01-01 (official-calculator cross-check)", run: (c) => c.calculateLinkedSchedule({ amount: 100, base_date: "2020-01-01", start_date: "2020-04-01", payments: 25, interval_months: 3 }), summarize: (o) => ({ base: o.base, p25: o.payments[24], totals: o.totals }) },
    { name: "building-inputs instalments with floor", run: (c) => c.calculateLinkedSchedule({ amount: 250000, code: 200010, base_month: "2025-12", start_date: "2026-01-31", payments: 6, interval_months: 2, no_decrease: true }), summarize: (o) => ({ base: o.base, payments: o.payments.map((p) => `${p.date} ${p.index_month} ${p.status} ${p.linked_amount} floor=${p.floor_applied}`), totals: o.totals }) },
    { name: "schedule unknown code", expectError: true, run: (c) => c.calculateLinkedSchedule({ amount: 100, code: 999999, base_month: "2025-01", start_date: "2025-03-01", payments: 3 }) },
    { name: "real change: salary 2015-2026 vs CPI", run: (c) => c.calculateRealChange({ values: [{ month: "2015-01", amount: 10000, label: "first job" }, { month: "2019-06", amount: 13000 }, { month: "2023-01", amount: 15500 }, { month: "2026-10", amount: 18000 }] }), summarize: (o) => ({ reference: o.reference, rows: o.rows.map((r) => `${r.month} ${r.amount} real=${r.real_amount} nom=${r.nominal_change_pct} inf=${r.inflation_pct} real=${r.real_change_pct}`), summary: o.summary }) },
    { name: "real change: rent in 2020-01 prices (unsorted input)", run: (c) => c.calculateRealChange({ values: [{ month: "2025-07", amount: 6500 }, { month: "2021-07", amount: 5200 }, { month: "2023-07", amount: 5900 }], in_prices_of: "2020-01" }) },
    { name: "real change across the 1985 rescale", run: (c) => c.calculateRealChange({ values: [{ month: "1984-06", amount: 100 }, { month: "1986-06", amount: 1500 }] }), summarize: (o) => ({ rows: o.rows, summary: o.summary, scale_breaks: o.scale_breaks }) },
    { name: "real change: flat price vs building inputs", run: (c) => c.calculateRealChange({ code: 200010, values: [{ month: "2018-03", amount: 1450000 }, { month: "2026-09", amount: 2300000 }] }) },
    { name: "real change unknown code", expectError: true, run: (c) => c.calculateRealChange({ code: 999999, values: [{ month: "2024-01", amount: 1 }, { month: "2025-01", amount: 2 }] }) },
    { name: "dwelling prices: latest by district", run: (c) => c.getDwellingPrices(), summarize: (o) => ({ ...o, notes: undefined }) },
    { name: "dwelling prices: since 2018-01", run: (c) => c.getDwellingPrices({ since: "2018-01" }), summarize: (o) => ({ national: o.national, districts: o.districts.map((d) => `${d.name} ${d.change_12m_pct} since=${d.change_since_pct} ann=${d.annualized_since_pct}`), missing: o.missing }) },
    { name: "dwelling prices: 2024-02", run: (c) => c.getDwellingPrices({ period: "2024-02" }), summarize: (o) => ({ ...o, notes: undefined }) },
    { name: "dwelling prices: 2015-06 (before the district series)", run: (c) => c.getDwellingPrices({ period: "2015-06", since: "2010-06" }), summarize: (o) => ({ national: o.national, districts: o.districts.length, missing: o.missing }) },
    { name: "dwelling prices: not published yet", expectError: true, run: (c) => c.getDwellingPrices({ period: "2026-09" }) },
    { name: "housing services: latest", run: (c) => c.getHousingServices(), summarize: (o) => ({ ...o, notes: undefined }) },
    { name: "housing services: since 2020-01", run: (c) => c.getHousingServices({ since: "2020-01" }), summarize: (o) => ({ period: o.period, cpi: o.cpi, housing: o.housing, components: o.components, related: o.related }) },
    { name: "housing services: 1985-06 since 1984-06 (1985 rescale)", run: (c) => c.getHousingServices({ month: "1985-06", since: "1984-06" }), summarize: (o) => ({ period: o.period, latest: o.latest_published, cpi: o.cpi, housing: o.housing, components: o.components, scale_breaks: o.scale_breaks }) },
    { name: "housing services: 1983-06", run: (c) => c.getHousingServices({ month: "1983-06" }), summarize: (o) => ({ period: o.period, cpi: o.cpi, housing: o.housing, components: o.components }) },
    { name: "housing services: before 1983", expectError: true, run: (c) => c.getHousingServices({ month: "1982-06" }) },
    { name: "housing services: not published yet", expectError: true, run: (c) => c.getHousingServices({ month: "2027-03" }) },
  ],
};
