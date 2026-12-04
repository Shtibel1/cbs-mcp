import { describe, expect, it } from "vitest";
import { CbsClient } from "../src/lib/cbs.js";
import type { IndexPoint } from "../src/lib/linkage.js";
import { MAX_REAL_VALUES, realValues } from "../src/lib/real.js";
import { NOW, fixtureFetch, jsonResponse, noNetwork, type Recorded } from "./helpers.js";

/** Synthetic monthly point; `old` is the value on an older base after a base change. */
function m(year: number, month: number, value: number, base = "B1", old?: { base: string; value: number }): IndexPoint {
  const p: IndexPoint = {
    period: `${year}-${String(month).padStart(2, "0")}`,
    year,
    month,
    value,
    base,
    percent_change: null,
    percent_change_yoy: null,
  };
  if (old) p.prev_bases = [{ base: old.base, value: old.value, coefficient: old.value / value }];
  return p;
}

const ym = (s: string) => {
  const [year, month] = s.split("-").map(Number);
  return { year, month };
};

const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

describe("realValues (pure)", () => {
  // 2024-12 -> 2025-01 is a base change: 2025-01 is 100 on B2 and 120 on B1.
  const pts = [m(2024, 1, 100), m(2024, 6, 105), m(2024, 12, 110), m(2025, 1, 100, "B2", { base: "B1", value: 120 }), m(2025, 6, 102, "B2", { base: "B1", value: 122.4 })];
  const pick = (period: string) => pts.filter((p) => p.period === period);
  const series = [...pick("2024-01"), ...pick("2024-06"), ...pick("2024-12"), ...pick("2025-01"), ...pick("2025-06")];

  it("deflates to the reference month across a base change, sorting the input", () => {
    const t = realValues(series, [{ month: ym("2025-06"), amount: 1300 }, { month: ym("2024-01"), amount: 1000, label: "start" }], ym("2025-06"));
    expect(t.reference).toEqual({ month: "2025-06", index_value: 102, index_base: "B2" });
    expect(t.rows.map((r) => r.month)).toEqual(["2024-01", "2025-06"]);
    // Inflation 2024-01 -> 2025-06 is 122.4 / 100 on the common base B1.
    expect(t.rows[0]).toMatchObject({ label: "start", real_amount: 1224, nominal_change_pct: null, cumulative_real_pct: 0 });
    expect(t.rows[1]).toMatchObject({ real_amount: 1300, nominal_change_pct: 30, inflation_pct: 22.4, real_change_pct: 6.21 });
    expect(t.summary).toMatchObject({
      from: "2024-01",
      to: "2025-06",
      months: 17,
      nominal_change_pct: 30,
      inflation_pct: 22.4,
      real_change_pct: 6.21,
      kept_up_with_inflation: true,
      inflation_matching_amount: 1224,
      gap: 76,
      highest_real: { month: "2025-06", real_amount: 1300 },
      lowest_real: { month: "2024-01", label: "start", real_amount: 1224 },
    });
    // 17 months: annualised = ratio^(12/17).
    expect(t.summary.real_annual_pct).toBeCloseTo((Math.pow(1.3 / 1.224, 12 / 17) - 1) * 100, 2);
  });

  it("reports lost purchasing power and leaves short spans un-annualised", () => {
    const t = realValues(series, [{ month: ym("2024-06"), amount: 1000 }, { month: ym("2024-12"), amount: 1020 }], ym("2024-01"));
    expect(t.rows[0].real_amount).toBe(952.38);
    expect(t.rows[1]).toMatchObject({ inflation_pct: 4.76, nominal_change_pct: 2, real_change_pct: -2.64 });
    expect(t.summary).toMatchObject({ months: 6, kept_up_with_inflation: false, inflation_matching_amount: 1047.62, gap: -27.62 });
    expect(t.summary.nominal_annual_pct).toBeNull();
    expect(t.summary.real_annual_pct).toBeNull();
    // Consecutive and cumulative changes agree over a 3-value chain.
    const three = realValues(series, [{ month: ym("2024-01"), amount: 100 }, { month: ym("2024-12"), amount: 110 }, { month: ym("2025-06"), amount: 115 }], ym("2025-06"));
    const chained = (1 + three.rows[1].real_change_pct! / 100) * (1 + three.rows[2].real_change_pct! / 100);
    expect((chained - 1) * 100).toBeCloseTo(three.rows[2].cumulative_real_pct, 1);
  });

  it("rejects bad input", () => {
    const one = [{ month: ym("2024-01"), amount: 1 }];
    expect(() => realValues(series, one, ym("2024-01"))).toThrow(/at least two/);
    expect(() => realValues(series, [...one, { month: ym("2024-01"), amount: 2 }], ym("2024-01"))).toThrow(/2024-01 appears more than once/);
    expect(() => realValues(series, [...one, { month: ym("2024-06"), amount: 0 }], ym("2024-01"))).toThrow(/positive/);
    expect(() => realValues(series, [...one, { month: ym("2024-03"), amount: 2 }], ym("2024-01"))).toThrow(/No published index value for 2024-03/);
    expect(() => realValues(series, [...one, { month: ym("2024-06"), amount: 2 }], ym("2023-01"))).toThrow(/reference month/);
    const many = Array.from({ length: MAX_REAL_VALUES + 1 }, (_, i) => ({ month: ym("2024-01"), amount: i + 1 }));
    expect(() => realValues(series, many, ym("2024-01"))).toThrow(/At most 120/);
  });
});

describe("calculateRealChange (recorded CBS responses)", () => {
  it("compares a salary history with the CPI in one request", async () => {
    const recorded: Recorded = { urls: [] };
    const out = await client(recorded).calculateRealChange({
      values: [
        { month: "2015-01", amount: 10_000, label: "first job" },
        { month: "2019-06", amount: 13_000 },
        { month: "2023-01", amount: 15_500 },
        { month: "2026-10", amount: 18_000 },
      ],
    });
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
    expect(out).toMatchObject({ code: 120010, name_he: "מדד המחירים לצרכן - כללי", latest_published: { period: "2026-10", value: 105.2, published_on: "2026-11-15" } });
    expect(out.reference).toEqual({ month: "2026-10", index_value: 105.2, index_base: "Average 2024" });
    expect(out.rows.map((r) => [r.month, r.real_amount, r.inflation_pct, r.real_change_pct])).toEqual([
      ["2015-01", 12084.34, null, null],
      ["2019-06", 15431.53, 1.8, 27.7],
      ["2023-01", 17118.91, 7.48, 10.93],
      ["2026-10", 18000, 10.44, 5.15],
    ]);
    expect(out.summary).toMatchObject({
      months: 141,
      nominal_change_pct: 80,
      inflation_pct: 20.84,
      real_change_pct: 48.95,
      nominal_annual_pct: 5.13,
      inflation_annual_pct: 1.62,
      real_annual_pct: 3.45,
      kept_up_with_inflation: true,
      inflation_matching_amount: 12084.34,
      gap: 5915.66,
      lowest_real: { month: "2015-01", label: "first job" },
    });
    expect(out.scale_breaks).toEqual([]);
  });

  it("agrees with the compounded published monthly changes", async () => {
    const c = client();
    const out = await c.calculateRealChange({ values: [{ month: "2015-01", amount: 100 }, { month: "2026-10", amount: 100 }] });
    const [series] = await c.getSeries([120010], { start: { year: 2015, month: 1 }, coefficients: true });
    const end = series.points.findIndex((p) => p.period === "2026-10");
    const compounded = series.points.slice(1, end + 1).reduce((f, p) => f * (1 + p.percent_change! / 100), 1);
    // Published monthly changes are rounded to 0.1%, so allow a small drift over 141 months.
    expect(out.summary.inflation_pct).toBeCloseTo((compounded - 1) * 100, 0);
    expect(out.summary.kept_up_with_inflation).toBe(false);
  });

  it("expresses rent in prices of an earlier month (in_prices_of)", async () => {
    const out = await client().calculateRealChange({
      values: [{ month: "2025-07", amount: 6500 }, { month: "2021-07", amount: 5200 }, { month: "2023-07", amount: 5900 }],
      in_prices_of: "2020-01",
    });
    expect(out.reference).toEqual({ month: "2020-01", index_value: 100.4, index_base: "Average 2018" });
    expect(out.rows.map((r) => [r.month, r.index_base, r.real_amount])).toEqual([
      ["2021-07", "Average 2020", 5113.15],
      ["2023-07", "Average 2022", 5336.7],
      ["2025-07", "Average 2024", 5527.2],
    ]);
    expect(out.summary).toMatchObject({ nominal_change_pct: 25, inflation_pct: 15.64, real_change_pct: 8.1, real_annual_pct: 1.97, gap: 486.93 });
  });

  it("stays correct across the 1985 CPI rescale (hyperinflation)", async () => {
    const out = await client().calculateRealChange({ values: [{ month: "1984-06", amount: 100 }, { month: "1986-06", amount: 1500 }] });
    // Product of the 24 published monthly changes July 1984 - June 1986 is 7.5876 (+658.76%).
    expect(out.summary).toMatchObject({ inflation_pct: 658.76, real_change_pct: 97.69, inflation_matching_amount: 758.76 });
    expect(out.scale_breaks.map((b) => b.period)).toContain("1985-01");
  });

  it("works with another monthly index", async () => {
    const out = await client().calculateRealChange({ code: 200010, values: [{ month: "2018-03", amount: 1_450_000 }, { month: "2026-09", amount: 2_300_000 }] });
    expect(out.name_he).toBe("מדד מחירי תשומה בבנייה למגורים - כללי");
    expect(out.rows[0]).toMatchObject({ index_value: 112.1, index_base: "July 2011", real_amount: 1873006.78 });
    expect(out.summary).toMatchObject({ inflation_pct: 28.68, real_change_pct: 23.27, kept_up_with_inflation: true });
  });

  it("validates input before touching the network", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW });
    const v = [{ month: "2024-01", amount: 100 }, { month: "2025-01", amount: 110 }];
    await expect(c.calculateRealChange({ values: v.slice(0, 1) })).rejects.toThrow(/between 2 and 120/);
    await expect(c.calculateRealChange({ values: [...v, { month: "2025-13", amount: 1 }] })).rejects.toThrow(/Invalid values\[2\]\.month/);
    await expect(c.calculateRealChange({ values: [...v, { month: "2026-11", amount: 1 }] })).rejects.toThrow(/2026-11 is not published yet/);
    await expect(c.calculateRealChange({ values: v, in_prices_of: "2027-01" })).rejects.toThrow(/2027-01 is not published yet/);
  });

  it("reports unknown codes, quarterly indices and months before the series starts", async () => {
    await expect(client().calculateRealChange({ code: 999999, values: [{ month: "2024-01", amount: 1 }, { month: "2025-01", amount: 2 }] })).rejects.toThrow(
      /No data for index code 999999/,
    );
    // Synthetic responses (labelled): a quarterly-only series, and a series that starts after the requested month.
    const quarterly = { month: null, quarter: [{ code: 194160, name: "Services", date: [{ year: 2026, quarter: 2, percent: 0.5, percentYear: 2, currBase: { baseDesc: "B", value: 101 }, prevBase: null }] }] };
    const q = new CbsClient({ fetch: (async () => jsonResponse(quarterly)) as unknown as typeof fetch, now: NOW, cacheTtlMs: 0 });
    await expect(q.calculateRealChange({ code: 194160, values: [{ month: "2025-01", amount: 1 }, { month: "2026-01", amount: 2 }] })).rejects.toThrow(/quarterly/);
    const late = { month: [{ code: 120010, name: "CPI", date: [{ year: 2026, month: 9, percent: 0, percentYear: 0, currBase: { baseDesc: "B", value: 100 }, prevBase: null }] }], quarter: null };
    const e = new CbsClient({ fetch: (async () => jsonResponse(late)) as unknown as typeof fetch, now: NOW, cacheTtlMs: 0 });
    await expect(e.calculateRealChange({ values: [{ month: "2026-08", amount: 1 }, { month: "2026-09", amount: 2 }] })).rejects.toThrow(/No published index value for 2026-08/);
  });
});
