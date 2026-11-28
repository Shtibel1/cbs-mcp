import { describe, expect, it } from "vitest";
import { CbsClient } from "../src/lib/cbs.js";
import type { IndexPoint } from "../src/lib/linkage.js";
import { addMonthsToDate, buildSchedule, paymentDates } from "../src/lib/schedule.js";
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

const d = (s: string) => {
  const [year, month, day] = s.split("-").map(Number);
  return { year, month, day };
};

const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

describe("payment dates", () => {
  it("clamps month-end days without drifting", () => {
    expect(addMonthsToDate(d("2026-01-31"), 1)).toEqual(d("2026-02-28"));
    expect(addMonthsToDate(d("2028-01-31"), 1)).toEqual(d("2028-02-29"));
    expect(addMonthsToDate(d("2026-11-15"), 2)).toEqual(d("2027-01-15"));
    // Every date is counted from the start, so 31 Jan -> 28 Feb -> 31 Mar (not 28 Mar).
    expect(paymentDates(d("2026-01-31"), 3, 1)).toEqual([d("2026-01-31"), d("2026-02-28"), d("2026-03-31")]);
    expect(paymentDates(d("2026-01-10"), 3, 3).map((x) => x.month)).toEqual([1, 4, 7]);
  });
});

describe("buildSchedule (pure)", () => {
  const pts = [m(2026, 1, 100), m(2026, 2, 102), m(2026, 3, 99), m(2026, 4, 104)];

  it("links each payment to the index known on its date and estimates unpublished ones", () => {
    // Known index: 1 Apr -> Feb, 16 Apr -> Mar, 1 May -> Mar, 16 May -> Apr, 16 Jun -> May (not published).
    const dates = [d("2026-04-01"), d("2026-04-16"), d("2026-05-16"), d("2026-06-16")];
    const t = buildSchedule(pts, { year: 2026, month: 1 }, dates, 1000);
    expect(t.payments.map((p) => [p.index_month, p.status, p.linked_amount])).toEqual([
      ["2026-02", "known", 1020],
      ["2026-03", "known", 990],
      ["2026-04", "known", 1040],
      ["2026-04", "estimated", 1040],
    ]);
    expect(t.totals).toEqual({ payments: 4, nominal: 4000, linked: 4090, difference: 90 });
    expect(t.known_totals).toEqual({ payments: 3, nominal: 3000, linked: 3050, difference: 50 });
    expect(t.estimated_totals).toEqual({ payments: 1, nominal: 1000, linked: 1040, difference: 40 });
  });

  it("applies the index floor per payment", () => {
    const t = buildSchedule(pts, { year: 2026, month: 2 }, [d("2026-05-01"), d("2026-06-01")], 1000, true);
    expect(t.payments[0]).toMatchObject({ index_month: "2026-03", linked_amount: 1000, difference: 0, floor_applied: true });
    expect(t.payments[0].change_pct).toBeCloseTo(-2.941, 3);
    expect(t.payments[1]).toMatchObject({ index_month: "2026-04", floor_applied: false });
    expect(t.payments[1].linked_amount).toBeCloseTo(1019.61, 2);
  });

  it("chain-links across a base change", () => {
    // New base from March: 50 on B2 equals 110 on B1.
    const chained = [m(2026, 1, 100), m(2026, 2, 110), m(2026, 3, 50, "B2", { base: "B1", value: 110 }), m(2026, 4, 55, "B2", { base: "B1", value: 121 })];
    const t = buildSchedule(chained, { year: 2026, month: 1 }, [d("2026-06-01")], 100);
    expect(t.payments[0]).toMatchObject({ index_month: "2026-04", index_value: 55, index_base: "B2", linked_amount: 121 });
  });

  it("fails clearly when the base month or a payment's index is missing", () => {
    expect(() => buildSchedule(pts, { year: 2025, month: 12 }, [d("2026-04-01")], 1)).toThrow(/base month 2025-12/);
    expect(() => buildSchedule(pts, { year: 2026, month: 1 }, [d("2026-01-20")], 1)).toThrow(/2025-12 \(payment 1 on 2026-01-20\)/);
  });
});

describe("CbsClient.calculateLinkedSchedule (recorded API)", () => {
  it("builds a monthly rent schedule from a contract date in one request", async () => {
    const recorded: Recorded = { urls: [] };
    const out = await client(recorded).calculateLinkedSchedule({ amount: 6000, base_date: "2025-06-10", start_date: "2025-07-01", payments: 24 });
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
    // Signed on 10 June 2025: the known index is April 2025.
    expect(out.base).toEqual({ period: "2025-04", value: 103.1, base: "Average 2024", date: "2025-06-10" });
    expect(out.latest_published).toEqual({ period: "2026-10", value: 105.2, published_on: "2026-11-15" });
    expect(out.name).toBe("Consumer Price Index - General");
    expect(out.payments[0]).toMatchObject({ n: 1, date: "2025-07-01", index_month: "2025-05", status: "known", linked_amount: 5982.54 });
    expect(out.payments[1]).toMatchObject({ index_month: "2025-06", linked_amount: 6000 });
    // 1 Dec 2026: October's index is already known (published 15 Nov).
    expect(out.payments[17]).toMatchObject({ date: "2026-12-01", index_month: "2026-10", status: "known", linked_amount: 6122.21 });
    expect(out.payments[18]).toMatchObject({ date: "2027-01-01", index_month: "2026-10", status: "estimated" });
    expect(out.totals).toEqual({ payments: 24, nominal: 144000, linked: 145868.09, difference: 1868.09 });
    expect(out.known_totals).toEqual({ payments: 18, nominal: 108000, linked: 109134.83, difference: 1134.83 });
    expect(out.estimated_totals).toEqual({ payments: 6, nominal: 36000, linked: 36733.26, difference: 733.26 });
  });

  it("floors payments below the base amount with no_decrease", async () => {
    const out = await client().calculateLinkedSchedule({ amount: 6000, base_date: "2025-06-10", start_date: "2025-07-01", payments: 24, no_decrease: true });
    expect(out.payments[0]).toMatchObject({ linked_amount: 6000, difference: 0, floor_applied: true });
    expect(out.totals.linked).toBe(145885.55);
  });

  it("matches the official CBS calculator and calculate_linked_amount across a base change", async () => {
    const c = client();
    const out = await c.calculateLinkedSchedule({ amount: 100, base_date: "2020-01-01", start_date: "2020-04-01", payments: 25, interval_months: 3 });
    expect(out.base).toMatchObject({ period: "2019-11", value: 100.8, base: "Average 2018" });
    const jan2026 = out.payments[23];
    expect(jan2026).toMatchObject({ date: "2026-01-01", index_month: "2025-11", index_base: "Average 2024", linked_amount: 117.25 });
    // Same dates through the official calculator (recorded response).
    const official = await c.calculateLinkedAmount({ amount: 100, from_date: "2020-01-01", to_date: "2026-01-01" });
    expect(jan2026.linked_amount).toBe(official.linked_amount);
    // The CBS calculator returned 117.13 for 2020-01-01 -> 2026-04-01 when checked live on 2026-11-28.
    expect(out.payments[24]).toMatchObject({ date: "2026-04-01", index_month: "2026-02", linked_amount: 117.13 });
    expect(out.payments[0]).toMatchObject({ index_month: "2020-02", linked_amount: 99.5 });
  });

  it("works with base_month for the residential building inputs index", async () => {
    const out = await client().calculateLinkedSchedule({
      amount: 250_000,
      code: 200010,
      base_month: "2025-12",
      start_date: "2026-01-31",
      payments: 6,
      interval_months: 2,
      no_decrease: true,
    });
    expect(out.base).toEqual({ period: "2025-12", value: 101.2, base: "July 2025" });
    expect(out.payments.map((p) => p.date)).toEqual(["2026-01-31", "2026-03-31", "2026-05-31", "2026-07-31", "2026-09-30", "2026-11-30"]);
    // Official calculator, 2026-01-31 -> 2026-11-28 (checked live on 2026-11-28): 257,905.14.
    expect(out.payments[5]).toMatchObject({ index_month: "2026-10", status: "known", linked_amount: 257905.14 });
    expect(out.totals).toEqual({ payments: 6, nominal: 1_500_000, linked: 1525197.63, difference: 25197.63 });
  });

  it("validates input before touching the network", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW });
    const base = { amount: 100, start_date: "2026-01-01", payments: 3 };
    await expect(c.calculateLinkedSchedule(base)).rejects.toThrow(/either base_month .* or base_date/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-01", base_date: "2025-01-01" })).rejects.toThrow(/not both/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-01", payments: 0 })).rejects.toThrow(/payments must be/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-01", payments: 361 })).rejects.toThrow(/payments must be/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-01", interval_months: 13 })).rejects.toThrow(/interval_months/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-13" })).rejects.toThrow(/Invalid base_month/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2025-01", start_date: "2026-02-30" })).rejects.toThrow(/no such calendar day/);
    await expect(c.calculateLinkedSchedule({ ...base, base_month: "2027-01" })).rejects.toThrow(/2027-01 is not published yet/);
    await expect(c.calculateLinkedSchedule({ ...base, amount: Number.NaN, base_month: "2025-01" })).rejects.toThrow(/finite/);
  });

  it("reports unknown codes, unpublished base months and quarterly indices", async () => {
    await expect(client().calculateLinkedSchedule({ amount: 100, code: 999999, base_month: "2025-01", start_date: "2025-03-01", payments: 3 })).rejects.toThrow(
      /No data for index code 999999/,
    );
    // Synthetic responses (labelled): a quarterly-only series, and a series that ends before the base month.
    const quarterly = { month: null, quarter: [{ code: 194160, name: "Services", date: [{ year: 2026, quarter: 2, percent: 0.5, percentYear: 2, currBase: { baseDesc: "B", value: 101 }, prevBase: null }] }] };
    const q = new CbsClient({ fetch: (async () => jsonResponse(quarterly)) as unknown as typeof fetch, now: NOW, cacheTtlMs: 0 });
    await expect(q.calculateLinkedSchedule({ amount: 1, code: 194160, base_month: "2026-04", start_date: "2026-09-01", payments: 1 })).rejects.toThrow(/quarterly/);
    const early = { month: [{ code: 120010, name: "CPI", date: [{ year: 2026, month: 9, percent: 0, percentYear: 0, currBase: { baseDesc: "B", value: 100 }, prevBase: null }] }], quarter: null };
    const e = new CbsClient({ fetch: (async () => jsonResponse(early)) as unknown as typeof fetch, now: NOW, cacheTtlMs: 0 });
    await expect(e.calculateLinkedSchedule({ amount: 1, base_month: "2026-08", start_date: "2026-11-01", payments: 1 })).rejects.toThrow(/no published value for the base month 2026-08/);
  });
});
