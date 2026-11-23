import { describe, expect, it } from "vitest";
import { annualChanges, BOI_TARGET_BAND } from "../src/lib/annual.js";
import { CbsClient } from "../src/lib/cbs.js";
import type { IndexPoint } from "../src/lib/linkage.js";
import { NOW, fixtureFetch, noNetwork, type Recorded } from "./helpers.js";

/** Synthetic monthly point; `old` is the value on an older base (with its coefficient) after a base change. */
function m(year: number, month: number, value: number, base = "B1", yoy: number | null = null, old?: { base: string; value: number }): IndexPoint {
  const p: IndexPoint = {
    period: `${year}-${String(month).padStart(2, "0")}`,
    year,
    month,
    value,
    base,
    percent_change: null,
    percent_change_yoy: yoy,
  };
  if (old) p.prev_bases = [{ base: old.base, value: old.value, coefficient: old.value / value }];
  return p;
}

/** Twelve months of a year, each `step` above the previous, starting at `from`. */
const year = (y: number, from: number, step = 0, base = "B1") => Array.from({ length: 12 }, (_, i) => m(y, i + 1, from + i * step, base));

describe("annualChanges (pure)", () => {
  it("computes December-over-December, annual-average and summary statistics", () => {
    const pts = [...year(2020, 100), ...year(2021, 101, 0.1), ...year(2022, 103, 0.2)];
    const t = annualChanges(pts, "monthly", 2021, 2022);
    expect(t.missing_years).toEqual([]);
    const [y21, y22] = t.years;
    // Dec 2021 = 101 + 11*0.1 = 102.1 vs Dec 2020 = 100
    expect(y21).toMatchObject({ year: 2021, complete: true, through: "2021-12", change_pct: 2.1 });
    // Average 2021 = 101.55 vs 100
    expect(y21.average_change_pct).toBe(1.55);
    // Dec 2022 = 105.2 vs 102.1
    expect(y22.change_pct).toBe(3.04);
    expect(t.summary.complete_years).toBe(2);
    expect(t.summary.cumulative_pct).toBe(5.2);
    expect(t.summary.average_annual_pct).toBeCloseTo(2.57, 2);
    expect(t.summary.highest).toEqual({ year: 2022, change_pct: 3.04 });
    expect(t.summary.lowest).toEqual({ year: 2021, change_pct: 2.1 });
    expect(t.summary.years_within_target).toBeUndefined();
    expect(y21.within_target).toBeUndefined();
  });

  it("reports an incomplete year as year-to-date and leaves it out of the summary", () => {
    const pts = [...year(2025, 100), m(2026, 1, 101), m(2026, 2, 102)];
    const t = annualChanges(pts, "monthly", 2025, 2026);
    expect(t.years[1]).toMatchObject({ year: 2026, complete: false, through: "2026-02", change_pct: 2, published_pct: null, average_change_pct: null });
    expect(t.years[0].change_pct).toBeNull(); // no December 2024 to compare with
    expect(t.summary).toMatchObject({ complete_years: 0, cumulative_pct: null, highest: null });
  });

  it("chain-links across a base change", () => {
    // Base changes in Jan 2022: new base value 100 equals 120 on the old base (coefficient 1.2).
    const pts = [
      ...year(2021, 110, 0, "Old"),
      m(2022, 1, 100, "New", null, { base: "Old", value: 120 }),
      ...Array.from({ length: 11 }, (_, i) => m(2022, i + 2, 100, "New", null, { base: "Old", value: 120 })),
    ];
    const t = annualChanges(pts, "monthly", 2022, 2022);
    // 120 / 110 on the old base; naively 100 / 110 would be -9.1%.
    expect(t.years[0].change_pct).toBe(9.09);
    expect(t.years[0].average_change_pct).toBe(9.09);
  });

  it("supports quarterly series (Q4 over Q4)", () => {
    const q = (y: number, quarter: number, value: number): IndexPoint => ({
      period: `${y}-Q${quarter}`,
      year: y,
      quarter,
      value,
      base: "B",
      percent_change: null,
      percent_change_yoy: null,
    });
    const pts = [q(2024, 1, 100), q(2024, 2, 100), q(2024, 3, 100), q(2024, 4, 100), q(2025, 1, 101), q(2025, 2, 102), q(2025, 3, 103), q(2025, 4, 104)];
    const t = annualChanges(pts, "quarterly", 2025, 2025);
    expect(t.years[0]).toMatchObject({ complete: true, through: "2025-Q4", change_pct: 4, average_change_pct: 2.5 });
  });

  it("judges the inflation target on the published rate and only from the target's first year", () => {
    const pts = [...year(2001, 100), ...year(2002, 100), ...year(2003, 100)];
    // December values: 2002 -> +3.04% computed but published 3.0; 2003 -> +3.5%.
    pts[23] = m(2002, 12, 103.04, "B1", 3.0);
    pts[35] = m(2003, 12, 106.6464, "B1", 3.5);
    const t = annualChanges(pts, "monthly", 2002, 2003, { low: 1, high: 3, since_year: 2002 });
    expect(t.years[0]).toMatchObject({ change_pct: 3.04, published_pct: 3, within_target: true });
    expect(t.years[1]).toMatchObject({ within_target: false });
    expect(t.summary).toMatchObject({ years_within_target: 1, years_above_target: 1, years_below_target: 0 });
    const early = annualChanges(pts, "monthly", 2002, 2002, BOI_TARGET_BAND);
    expect(early.years[0].within_target).toBeNull(); // before 2003
  });

  it("lists requested years without observations", () => {
    const t = annualChanges(year(2024, 100), "monthly", 2023, 2025);
    expect(t.missing_years).toEqual([2023, 2025]);
    expect(t.years.map((r) => r.year)).toEqual([2024]);
  });
});

describe("CbsClient.getAnnualChanges (recorded API responses)", () => {
  const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

  it("defaults to the CPI over the last 10 years, matching CBS's published annual inflation", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).getAnnualChanges(120010);
    const priceUrl = recorded.urls.find((u) => u.pathname.endsWith("/data/price"))!;
    expect(priceUrl.searchParams.get("startPeriod")).toBe("01-2016");
    expect(priceUrl.searchParams.get("endPeriod")).toBe("12-2026");
    expect(res).toMatchObject({ code: 120010, name_he: "מדד המחירים לצרכן - כללי", start_year: 2017, end_year: 2026, missing_years: [] });
    const byYear = Object.fromEntries(res.years.map((y) => [y.year, y]));
    // Official December-over-December CPI inflation.
    expect(byYear[2020]).toMatchObject({ change_pct: -0.69, published_pct: -0.7, within_target: false });
    expect(byYear[2022]).toMatchObject({ change_pct: 5.26, published_pct: 5.3, within_target: false });
    expect(byYear[2023]).toMatchObject({ published_pct: 3, within_target: true });
    expect(byYear[2024]).toMatchObject({ published_pct: 3.2, within_target: false });
    expect(byYear[2025]).toMatchObject({ change_pct: 2.64, published_pct: 2.6, average_change_pct: 3.03, within_target: true });
    // 2025 spans the January 2025 base change (Average 2022 -> Average 2024).
    for (const y of res.years.filter((r) => r.complete)) expect(Math.abs(y.change_pct! - y.published_pct!)).toBeLessThan(0.06);
    // 2026 is year-to-date through October.
    expect(byYear[2026]).toMatchObject({ complete: false, through: "2026-10", change_pct: 1.54, published_pct: null, within_target: null });
    expect(res.summary).toMatchObject({
      complete_years: 9,
      cumulative_pct: 19.36,
      average_annual_pct: 1.99,
      highest: { year: 2022, change_pct: 5.26 },
      lowest: { year: 2020, change_pct: -0.69 },
      years_within_target: 3,
      years_above_target: 2,
      years_below_target: 4,
    });
    expect(res.target_band).toMatchObject({ low: 1, high: 3, since_year: 2003 });
  });

  it("handles old CPI bases and the 2003 start of the inflation target", async () => {
    const res = await client().getAnnualChanges(120010, 2000, 2006);
    expect(res.years.map((y) => y.published_pct)).toEqual([0, 1.4, 6.5, -1.9, 1.2, 2.4, -0.1]);
    expect(res.years.map((y) => y.within_target)).toEqual([null, null, null, false, true, true, false]);
  });

  it("works for other indices without the CPI target", async () => {
    const res = await client().getAnnualChanges(40010, 2020, 2025);
    expect(res.name).toBe("Prices of Dwellings");
    expect(res.years.map((y) => y.published_pct)).toEqual([4, 13.1, 14.7, -1, 7.7, -1]);
    expect(res.summary.highest).toEqual({ year: 2022, change_pct: 14.68 });
    expect(res.target_band).toBeUndefined();
    expect(res.years[0].within_target).toBeUndefined();
  });

  it("works for quarterly series", async () => {
    const res = await client().getAnnualChanges(194160, 2023, 2026);
    expect(res.frequency).toBe("quarterly");
    expect(res.measure).toMatch(/^Q4 over previous Q4/);
    expect(res.missing_years).toEqual([2023]); // the series starts in 2024-Q4
    const y2025 = res.years.find((y) => y.year === 2025)!;
    expect(y2025).toMatchObject({ complete: true, through: "2025-Q4", change_pct: -3.08, published_pct: -3.1 });
    expect(res.years.at(-1)).toMatchObject({ year: 2026, complete: false, through: "2026-Q2" });
  });

  it("repairs the CPI's January 1985 rescale (hyperinflation years match CBS)", async () => {
    const res = await client().getAnnualChanges(120010, 1983, 1987);
    expect(res.scale_breaks).toEqual([
      { period: "1985-01", factor: 0.01 },
      { period: "1986-01", factor: 100 },
    ]);
    expect(res.years.map((y) => y.published_pct)).toEqual([190.7, 444.9, 185.2, 19.7, 16.1]);
    // Pre-1985 values carry few significant digits, so allow 0.3% relative rounding drift.
    for (const y of res.years) expect(Math.abs(y.change_pct! - y.published_pct!) / y.published_pct!).toBeLessThan(0.003);
    expect(res.summary.highest).toMatchObject({ year: 1984 });
    expect(res.years.find((y) => y.year === 1985)!.average_change_pct).toBeCloseTo(304.6, 0);
  });

  it("fixes history, linkage and comparisons across the 1985 rescale", async () => {
    const c = client();
    const h = await c.getHistory(120010, "1984-06", "1986-06");
    expect(h.scale_breaks).toHaveLength(2);
    expect(h.min.period).toBe("1984-06"); // was 1985-01 before the fix
    expect(h.change_pct).toBe(658.76); // published 12-month changes: 380.5% then 57.9%
    const l = await c.calculateLinkedAmount({ amount: 100, from_month: "1984-12", to_month: "1985-12" });
    expect(l.change_pct).toBeCloseTo(185.2, 0); // was -97.1% before the fix
    const recent = await c.getHistory(120010, "2023-01", "2026-10");
    expect(recent.scale_breaks).toBeUndefined();
  });

  it("explains unknown codes", async () => {
    await expect(client().getAnnualChanges(999999, 2024, 2025)).rejects.toThrow(/No data for index code 999999/);
  });

  it("validates years before calling the API", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW, retryDelayMs: 0 });
    await expect(c.getAnnualChanges(120010, 2026, 2020)).rejects.toThrow(/must not be after/);
    await expect(c.getAnnualChanges(120010, 1940, 1950)).rejects.toThrow(/between 1951 and 2026/);
    await expect(c.getAnnualChanges(120010, 2020, 2027)).rejects.toThrow(/end_year must be a year between 1951 and 2026/);
    await expect(c.getAnnualChanges(120010, 1951, 2040)).rejects.toThrow(/between 1951 and 2026/);
  });
});
