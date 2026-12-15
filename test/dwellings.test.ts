import { describe, expect, it } from "vitest";
import { CbsClient } from "../src/lib/cbs.js";
import { dwellingPeriod, dwellingPublicationDate, dwellingRow, isDwellingCode, latestDwellingPeriod } from "../src/lib/dwellings.js";
import type { IndexPoint } from "../src/lib/linkage.js";
import { NOW, fixtureFetch, noNetwork, type Recorded } from "./helpers.js";

const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

/** Synthetic monthly point. */
function m(year: number, month: number, value: number, yoy: number | null = null): IndexPoint {
  return { period: `${year}-${String(month).padStart(2, "0")}`, year, month, value, base: "B", percent_change: null, percent_change_yoy: yoy };
}

describe("dwelling periods (pure)", () => {
  it("labels the two-month window and its publication date", () => {
    expect(dwellingPeriod({ year: 2026, month: 8 })).toEqual({
      period: "2026-08",
      covers: ["2026-08", "2026-09"],
      label: "August–September 2026",
      label_he: "אוגוסט–ספטמבר 2026",
      published_on: "2026-11-15",
    });
    const dec = dwellingPeriod({ year: 2025, month: 12 });
    expect(dec.covers).toEqual(["2025-12", "2026-01"]);
    expect(dec.label).toBe("December 2025–January 2026");
    expect(dec.label_he).toBe("דצמבר 2025–ינואר 2026");
    expect(dwellingPublicationDate({ year: 2025, month: 11 })).toBe("2026-02-15");
  });

  it("knows the latest published period by the 15th-at-18:30 rule", () => {
    expect(latestDwellingPeriod({ year: 2026, month: 12, day: 15 })).toEqual({ year: 2026, month: 8 });
    expect(latestDwellingPeriod({ year: 2026, month: 12, day: 16 })).toEqual({ year: 2026, month: 9 });
    expect(latestDwellingPeriod({ year: 2027, month: 2, day: 1 })).toEqual({ year: 2026, month: 10 });
  });

  it("recognises the dwelling codes", () => {
    expect([40010, 70000, 60000, 60500].every(isDwellingCode)).toBe(true);
    expect(isDwellingCode(120010)).toBe(false);
  });
});

describe("dwellingRow (pure)", () => {
  const pts = [m(2024, 1, 100), m(2024, 6, 104), m(2025, 1, 103), m(2025, 6, 110, 5.8)];
  const base = { code: 1, name: "X", name_he: "א" };

  it("prefers the published 12-month change and computes it otherwise", () => {
    expect(dwellingRow(pts, { ...base, period: { year: 2025, month: 6 } })).toMatchObject({ change_12m_pct: 5.8, change_12m_source: "published" });
    expect(dwellingRow(pts, { ...base, period: { year: 2025, month: 1 } })).toMatchObject({ change_12m_pct: 3, change_12m_source: "computed" });
    expect(dwellingRow(pts, { ...base, period: { year: 2024, month: 6 } })).toMatchObject({ change_12m_pct: null, change_12m_source: null });
  });

  it("adds the change since an earlier period, annualized from 12 months", () => {
    const row = dwellingRow(pts, { ...base, period: { year: 2025, month: 6 }, since: { year: 2024, month: 1 } });
    expect(row).toMatchObject({ change_since_pct: 10, annualized_since_pct: 6.96 });
    const short = dwellingRow(pts, { ...base, period: { year: 2025, month: 6 }, since: { year: 2025, month: 1 } });
    expect(short).toMatchObject({ change_since_pct: 6.8, annualized_since_pct: null });
    expect(dwellingRow(pts, { ...base, period: { year: 2025, month: 6 }, since: { year: 2023, month: 1 } })).toMatchObject({ change_since_pct: null });
  });

  it("returns null for a period without a value", () => {
    expect(dwellingRow(pts, { ...base, period: { year: 2025, month: 3 } })).toBeNull();
  });
});

describe("CbsClient.getDwellingPrices (recorded API responses)", () => {
  it("returns the latest period for the country, new dwellings and every district in one request", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).getDwellingPrices();
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
    expect(res.period).toMatchObject({ period: "2026-08", label: "August–September 2026", published_on: "2026-11-15" });
    expect(res.provisional).toBe(true);
    expect(res.next_publication).toMatchObject({ period: "2026-09", published_on: "2026-12-15" });
    expect(res.national).toMatchObject({ code: 40010, value: 588.2, change_pct: -0.2, change_12m_pct: -1.5, change_12m_source: "published" });
    expect(res.new_dwellings).toMatchObject({ code: 70000, value: 533.7, change_pct: -0.7, change_12m_pct: -0.2 });
    expect(res.missing).toEqual([]);
  });

  it("matches the CBS press release for the districts (August–September 2026)", async () => {
    const res = await client().getDwellingPrices();
    // Published on 2026-11-15: 12-month change Haifa +0.3, Jerusalem -0.1, North -0.3, South -1.6, Center -2.0, Tel Aviv -2.1.
    expect(res.districts.map((d) => [d.name, d.change_12m_pct])).toEqual([
      ["Haifa", 0.3],
      ["Jerusalem", -0.1],
      ["North", -0.3],
      ["South", -1.6],
      ["Center", -2],
      ["Tel Aviv", -2.1],
    ]);
    expect(res.districts.every((d) => d.change_12m_source === "computed")).toBe(true);
    // Change vs July–August as published: Tel Aviv -0.8, South -0.6, Haifa +0.8, North +0.4, Jerusalem 0.
    const byName = Object.fromEntries(res.districts.map((d) => [d.name, d.change_pct]));
    expect(byName).toMatchObject({ "Tel Aviv": -0.8, South: -0.6, Center: -0.2, Haifa: 0.8, North: 0.4, Jerusalem: 0 });
    expect(res.highest_12m).toEqual({ name: "Haifa", change_12m_pct: 0.3 });
    expect(res.lowest_12m).toEqual({ name: "Tel Aviv", change_12m_pct: -2.1 });
  });

  it("chain-links the change since an earlier period and fetches new dwellings apart before 2018-11", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).getDwellingPrices({ since: "2018-01" });
    const ids = recorded.urls.filter((u) => u.pathname.endsWith("/data/price")).map((u) => u.searchParams.get("id"));
    expect(ids.sort()).toEqual(["40010,60000,60100,60200,60300,60400,60500", "70000"]);
    expect(res.since?.label).toBe("January–February 2018");
    expect(res.national).toMatchObject({ change_since_pct: 44.77, annualized_since_pct: 4.4 });
    const tlv = res.districts.find((d) => d.name === "Tel Aviv");
    expect(tlv).toMatchObject({ change_since_pct: 34.38, annualized_since_pct: 3.5 });
    expect(res.new_dwellings?.change_since_pct).toBeNull();
    expect(res.missing).toEqual([{ code: 70000, name: "New dwellings", reason: "no value for since=2018-01 (available from 2018-11)" }]);
  });

  it("returns an older, final period", async () => {
    const res = await client().getDwellingPrices({ period: "2024-02" });
    expect(res.period.label).toBe("February–March 2024");
    expect(res.provisional).toBe(false);
    expect(res.national).toMatchObject({ value: 574.9, change_12m_pct: 1.1 });
    expect(res.new_dwellings).toMatchObject({ value: 526.1, change_12m_pct: -1.5 });
    expect(res.districts[0]).toMatchObject({ name: "Haifa", change_12m_pct: 4.8 });
    expect(res.districts).toHaveLength(6);
  });

  it("explains which series did not exist yet", async () => {
    const res = await client().getDwellingPrices({ period: "2015-06", since: "2010-06" });
    expect(res.national).toMatchObject({ value: 368.3, change_12m_pct: 5.9, change_since_pct: 41.49, annualized_since_pct: 7.19 });
    expect(res.new_dwellings).toBeNull();
    expect(res.districts).toEqual([]);
    expect(res.highest_12m).toBeNull();
    expect(res.missing).toHaveLength(7);
    expect(res.missing[1]).toEqual({ code: 60000, name: "Jerusalem", reason: "available from 2017-10" });
  });

  it("validates periods before any request", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW, retryDelayMs: 0 });
    await expect(c.getDwellingPrices({ period: "2026-09" })).rejects.toThrow(/September–October 2026 \(2026-09\) is not published yet: it is due on 2026-12-15/);
    await expect(c.getDwellingPrices({ period: "1993-12" })).rejects.toThrow(/1994-01 or later/);
    await expect(c.getDwellingPrices({ period: "2024-01", since: "2024-01" })).rejects.toThrow(/since must be before period/);
    await expect(c.getDwellingPrices({ period: "2024-13" })).rejects.toThrow(/month must be 01-12/);
  });

  it("dates the dwelling indices' publication two months after the CPI's", async () => {
    const res = await client().getLatestIndex(70000, 3);
    expect(res.latest).toMatchObject({ period: "2026-08", published_on: "2026-11-15" });
  });
});
