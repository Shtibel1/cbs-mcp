import { describe, expect, it } from "vitest";
import { CbsClient } from "../src/lib/cbs.js";
import { change12m, changeSince, housingRow, rentVsOwned } from "../src/lib/housing.js";
import type { IndexPoint } from "../src/lib/linkage.js";
import { NOW, fixtureFetch, noNetwork, type Recorded } from "./helpers.js";

const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

function m(year: number, month: number, value: number, yoy: number | null = null): IndexPoint {
  return { period: `${year}-${String(month).padStart(2, "0")}`, year, month, value, base: "B", percent_change: null, percent_change_yoy: yoy };
}

describe("housing rows (pure)", () => {
  const pts = [m(2024, 1, 100), m(2025, 1, 104), m(2025, 6, 110, 5.8)];

  it("prefers the published 12-month change and computes it otherwise", () => {
    expect(change12m(pts, { year: 2025, month: 6 })).toBe(5.8);
    expect(change12m(pts, { year: 2025, month: 1 })).toBe(4);
    expect(change12m(pts, { year: 2024, month: 1 })).toBeNull();
    expect(change12m(pts, { year: 2023, month: 1 })).toBeNull();
  });

  it("computes the change since an earlier month", () => {
    expect(changeSince(pts, { year: 2024, month: 1 }, { year: 2025, month: 6 })).toBe(10);
    expect(changeSince(pts, { year: 2023, month: 1 }, { year: 2025, month: 6 })).toBeNull();
  });

  it("reports the gap to the CPI in percentage points, except on the CPI itself", () => {
    const row = housingRow(pts, { code: 120460, name: "Rent", name_he: "שכר דירה" }, { year: 2025, month: 6 }, 2.3, {
      month: { year: 2024, month: 1 },
      cpi_change_pct: 6,
    });
    expect(row).toMatchObject({ change_12m_pct: 5.8, vs_cpi_12m_pp: 3.5, change_since_pct: 10, vs_cpi_since_pp: 4 });
    const cpi = housingRow(pts, { code: 120010, name: "CPI", name_he: "מדד" }, { year: 2025, month: 6 }, 5.8);
    expect(cpi).toMatchObject({ vs_cpi_12m_pp: null });
    expect(cpi).not.toHaveProperty("change_since_pct");
    expect(housingRow(pts, { code: 1, name: "X", name_he: "א" }, { year: 2025, month: 3 }, 1)).toBeNull();
  });

  it("compares rent with owned dwellings' services", () => {
    const rent = { change_12m_pct: 3.2 } as never;
    const owned = { change_12m_pct: 4 } as never;
    expect(rentVsOwned(rent, owned)).toBe(-0.8);
    expect(rentVsOwned(null, owned)).toBeNull();
  });
});

describe("CbsClient.getHousingServices (recorded API responses)", () => {
  it("returns the latest month for the housing group, its components and maintenance in one request", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).getHousingServices();
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
    expect(res.period).toBe("2026-11");
    expect(res.published_on).toBe("2026-12-15");
    expect(res.latest_published).toBe("2026-11");
    expect(res.cpi).toMatchObject({ code: 120010, value: 105, monthly_pct: -0.2, change_12m_pct: 1.4, vs_cpi_12m_pp: null });
    expect(res.housing).toMatchObject({ code: 120450, name_he: "דיור", value: 109.3, change_12m_pct: 4.1, vs_cpi_12m_pp: 2.7 });
    expect(res.components.map((c) => [c.code, c.change_12m_pct, c.vs_cpi_12m_pp])).toEqual([
      [120460, 3.2, 1.8],
      [120490, 4, 2.6],
      [120510, 9.3, 7.9],
    ]);
    expect(res.components[0].name_he).toContain("שכר דירה");
    expect(res.related).toMatchObject([{ code: 120520, change_12m_pct: 1.4, vs_cpi_12m_pp: 0 }]);
    expect(res.rent_minus_owned_12m_pp).toBe(-0.8);
    expect(res.missing).toEqual([]);
    expect(res).not.toHaveProperty("since");
  });

  it("chain-links the change since an earlier month and compares it with the CPI", async () => {
    const res = await client().getHousingServices({ since: "2020-01" });
    expect(res.since).toBe("2020-01");
    expect(res.period).toBe("2026-11");
    expect(res.cpi).toMatchObject({ change_since_pct: 19.3, vs_cpi_since_pp: null });
    expect(res.housing).toMatchObject({ change_since_pct: 27.24, vs_cpi_since_pp: 7.94 });
    expect(res.components.map((c) => [c.code, c.change_since_pct, c.vs_cpi_since_pp])).toEqual([
      [120460, 23.41, 4.11],
      [120490, 26.34, 7.04],
      [120510, 60.94, 41.64],
    ]);
    expect(res.related[0]).toMatchObject({ change_since_pct: 19.98, vs_cpi_since_pp: 0.68 });
  });

  it("links across the January 1985 division by 100 and still reports the real latest month", async () => {
    const res = await client().getHousingServices({ month: "1985-06", since: "1984-06" });
    expect(res.period).toBe("1985-06");
    expect(res.latest_published).toBe("2026-11");
    // Published 12-month changes for June 1985: CPI +380.5%, housing +353.3%, rent +398.3%.
    expect(res.cpi).toMatchObject({ change_12m_pct: 380.5, change_since_pct: 380.45 });
    expect(res.housing).toMatchObject({ change_12m_pct: 353.3, change_since_pct: 353.26 });
    expect(res.components[0]).toMatchObject({ code: 120460, change_since_pct: 398.32 });
    expect(res.scale_breaks).toContainEqual({ period: "1985-01", factor: 0.01 });
  });

  it("returns null 12-month changes in the first year of the housing series", async () => {
    const res = await client().getHousingServices({ month: "1983-06" });
    expect(res.published_on).toBe("1983-07-15");
    expect(res.housing).toMatchObject({ value: 1151.9, change_12m_pct: null, vs_cpi_12m_pp: null });
    expect(res.cpi?.change_12m_pct).toBe(132.4);
    expect(res.components).toHaveLength(3);
  });

  it("rejects a month that is not published yet", async () => {
    await expect(client().getHousingServices({ month: "2027-03" })).rejects.toThrow(/latest published CPI is for 2026-11; 2027-03 is not available yet/);
  });

  it("validates months before any request", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW, retryDelayMs: 0 });
    await expect(c.getHousingServices({ month: "1982-06" })).rejects.toThrow(/1983-01 or later/);
    await expect(c.getHousingServices({ since: "1980-01" })).rejects.toThrow(/since must be 1983-01 or later/);
    await expect(c.getHousingServices({ month: "2020-01", since: "2021-01" })).rejects.toThrow(/since must be before month/);
    await expect(c.getHousingServices({ month: "2020-13" })).rejects.toThrow(/month must be 01-12/);
  });
});
