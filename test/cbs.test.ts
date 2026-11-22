import { describe, expect, it } from "vitest";
import { CbsApiError, CbsClient } from "../src/lib/cbs.js";
import { NOW, fixtureFetch, jsonResponse, noNetwork, type Recorded } from "./helpers.js";

const client = (recorded?: Recorded) => new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, retryDelayMs: 0 });

describe("CbsClient (recorded API responses)", () => {
  it("lists chapters with subjects in both languages", async () => {
    const res = await client().listChapters();
    expect(res.index_count).toBe(1347);
    const cpi = res.chapters[0];
    expect(cpi).toMatchObject({ id: "a", name: "Consumer Prices Index", name_he: "מדד המחירים לצרכן", main_code: 120010 });
    expect(cpi.subjects.map((s) => s.id)).toEqual([37, 38, 39, 40, 41]);
  });

  it("rejects unknown chapters in search", async () => {
    await expect(client().searchIndices("food", { chapter: "zz" })).rejects.toThrow(/Unknown chapter "zz"/);
  });

  it("gets the latest CPI with publication date and chain-linked window change", async () => {
    const res = await client().getLatestIndex(120010, 13);
    expect(res.latest).toMatchObject({
      period: "2026-10",
      value: 105.2,
      base: "Average 2024",
      percent_change: -0.1,
      percent_change_yoy: 1.1,
      published_on: "2026-11-15",
    });
    expect(res.recent).toHaveLength(13);
    expect(res.recent[0].period).toBe("2025-10");
    expect(res.recent.every((p) => p.prev_bases === undefined)).toBe(true);
    expect(res.change_over_window_pct).toBe(1.06); // published YoY: 1.1
    expect(res.name_he).toBe("מדד המחירים לצרכן - כללי");
  });

  it("explains unknown codes", async () => {
    await expect(client().getLatestIndex(999999, 1)).rejects.toThrow(/No data for index code 999999/);
  });

  it("builds a continuous history across the January 2025 base change", async () => {
    const res = await client().getHistory(120010, "2023-01", "2026-10");
    expect(res.count).toBe(46);
    expect(res.base_changes).toEqual([{ period: "2025-01", from_base: "Average 2022", to_base: "Average 2024", coefficient: 1.074 }]);
    expect(res.rebased_to).toBe("Average 2024");
    const dec = res.observations.find((o) => o.period === "2024-12")!;
    expect(dec.value).toBe(108.4);
    expect(dec.rebased_value).toBeCloseTo(108.4 / 1.074, 3);
    // Naively comparing 102.3 (2022 base) with 105.2 (2024 base) would say +2.8%.
    expect(res.change_pct).toBe(10.44);
    expect(res.annualized_pct).toBe(2.68);
    expect(res.max).toEqual({ period: "2026-08", value: 105.8 });
    expect(res.truncated).toBe(false);
  });

  it("validates history ranges before calling the API", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW });
    await expect(c.getHistory(120010, "2026-05", "2026-01")).rejects.toThrow(/must not be after/);
    await expect(c.getHistory(120010, "2026-5")).rejects.toThrow(/YYYY-MM/);
  });

  it("handles housing prices (rolling two-month index on an old base)", async () => {
    const res = await client().getHistory(40010, "2025-01", "2026-08");
    expect(res).toMatchObject({ count: 20, change_pct: -3.54, base_changes: [], rebased_to: "Average 1993" });
  });

  it("compares indices and ranks them", async () => {
    const res = await client().compareIndices([120010, 120030, 110045, 110050, 120450, 121320, 121230, 120850], "2025-10", "2026-10");
    expect(res.missing).toEqual([]);
    expect(res.ranked[0]).toMatchObject({ code: 120450, name: "Housing", change_pct: 4.19 });
    expect(res.ranked.at(-1)).toMatchObject({ code: 120850, change_pct: -4.7 });
    const cpi = res.ranked.find((r) => r.code === 120010)!;
    expect(cpi).toMatchObject({ change_pct: 1.06, annualized_pct: 1.06, from: { period: "2025-10" }, to: { period: "2026-10" } });
    expect(res.ranked.map((r) => r.change_pct)).toEqual([...res.ranked.map((r) => r.change_pct)].sort((a, b) => b - a));
  });

  it("validates compare input", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW });
    await expect(c.compareIndices([], "2025-01")).rejects.toThrow(/at least one/);
    await expect(c.compareIndices(Array.from({ length: 13 }, (_, i) => 120000 + i), "2025-01")).rejects.toThrow(/at most 12/);
    await expect(c.compareIndices([120010], "2025-01", "2025-01")).rejects.toThrow(/after start_month/);
  });

  it("summarizes the CPI in one request", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).getCpiSummary();
    expect(res.period).toBe("2026-10");
    expect(res.published_on).toBe("2026-11-15");
    expect(res.headline).toMatchObject({ code: 120010, value: 105.2, monthly_pct: -0.1, yoy_pct: 1.1 });
    expect(res.core.map((r) => r.code)).toEqual([120030, 110045, 110040, 120020]);
    expect(res.core[0]).toMatchObject({ name_he: "המדד ללא ירקות ופירות וללא דיור", yoy_pct: -0.2 });
    expect(res.groups).toHaveLength(10);
    expect(res.fastest_rising_yoy.map((r) => r.code)).toEqual([120450, 121430, 120520]);
    expect(res.falling_yoy.map((r) => r.code)).toEqual([120850, 120660, 121320, 110050]);
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
  });
});

describe("calculate_linked_amount", () => {
  it("links by index months and matches the official calculator to the agora", async () => {
    const months = await client().calculateLinkedAmount({ amount: 100, from_month: "2019-11", to_month: "2025-11" });
    expect(months).toMatchObject({
      method: "index_months",
      from: { period: "2019-11", value: 100.8, base: "Average 2018" },
      to: { period: "2025-11", value: 103.6, base: "Average 2024" },
      chaining_coefficient: 1.140778,
      linked_amount: 117.25,
    });
    // Same months via the official CBS calculator (dates whose known index is 2019-11 and 2025-11).
    const official = await client().calculateLinkedAmount({ amount: 100, from_date: "2020-01-01", to_date: "2026-01-01" });
    expect(official).toMatchObject({ method: "dates", from: { period: "2019-11", date: "2020-01-01" }, to: { period: "2025-11" }, linked_amount: 117.25 });
    expect(Math.abs(months.factor - official.factor)).toBeLessThan(0.0001);
  });

  it("deflates when to_month is before from_month", async () => {
    const res = await client().calculateLinkedAmount({ amount: 117.25, from_month: "2025-11", to_month: "2019-11" });
    expect(res.linked_amount).toBe(100);
    expect(res.change_pct).toBeLessThan(0);
  });

  it("defaults to the latest published month", async () => {
    const res = await client().calculateLinkedAmount({ amount: 5000, from_month: "2024-12" });
    expect(res).toMatchObject({ to: { period: "2026-10" }, chaining_coefficient: 1.074, linked_amount: 5211.48, difference: 211.48 });
  });

  it("applies the index floor when the CPI fell", async () => {
    const res = await client().calculateLinkedAmount({ amount: 5000, from_month: "2026-08", to_month: "2026-10", no_decrease: true });
    expect(res).toMatchObject({ factor: 0.994329, linked_amount: 5000, floor_applied: true, difference: 0 });
  });

  it("uses the construction inputs index with US-ordered calculator dates", async () => {
    const recorded: Recorded = { urls: [] };
    const res = await client(recorded).calculateLinkedAmount({ amount: 1_000_000, code: 200010, from_date: "2023-06-01", to_date: "2026-11-01" });
    expect(res).toMatchObject({
      name: "Price index of input in residential building - general",
      from: { period: "2023-04", value: 129.3, base: "July 2011" },
      to: { period: "2026-09", value: 104 },
      chaining_coefficient: 1.387,
      linked_amount: 1115607.12,
    });
    const calc = recorded.urls.find((u) => u.pathname.includes("/calculator/"))!;
    expect(calc.searchParams.get("date")).toBe("06-01-2023");
    expect(calc.searchParams.get("toDate")).toBe("11-01-2026");
  });

  it("validates input without touching the network", async () => {
    const c = new CbsClient({ fetch: noNetwork, now: NOW });
    await expect(c.calculateLinkedAmount({ amount: 1 })).rejects.toThrow(/either from_month/);
    await expect(c.calculateLinkedAmount({ amount: 1, from_month: "2025-01", from_date: "2025-01-01" })).rejects.toThrow(/not both/);
    await expect(c.calculateLinkedAmount({ amount: 1, from_month: "2025-01", to_date: "2025-05-01" })).rejects.toThrow(/to_month together/);
    await expect(c.calculateLinkedAmount({ amount: 1, from_date: "2025-01-01", to_date: "2026-12-01" })).rejects.toThrow(/future/);
    await expect(c.calculateLinkedAmount({ amount: 1, from_date: "2025-05-01", to_date: "2025-01-01" })).rejects.toThrow(/before to_date/);
    await expect(c.calculateLinkedAmount({ amount: Number.NaN, from_month: "2025-01" })).rejects.toThrow(/finite/);
  });

  it("explains months that are not published yet", async () => {
    const row = (month: number) => ({ year: 2026, month, percent: 0, percentYear: 1, currBase: { baseDesc: "Average 2024", value: 105 }, prevBase: null });
    const c = new CbsClient({
      now: NOW,
      fetch: (async () => jsonResponse({ month: [{ code: 120010, name: "CPI", date: [row(10), row(9)] }], quarter: null })) as typeof fetch,
    });
    await expect(c.calculateLinkedAmount({ amount: 1, from_month: "2026-09", to_month: "2026-11" })).rejects.toThrow(
      /no published value for 2026-11 yet \(latest available: 2026-10\)/,
    );
    await expect(c.calculateLinkedAmount({ amount: 1, from_month: "2026-08", to_month: "2026-10" })).rejects.toThrow(/no published value for 2026-08/);
  });

  it("turns calculator validation errors into a helpful message", async () => {
    let calls = 0;
    const c = new CbsClient({
      now: NOW,
      retryDelayMs: 0,
      fetch: (async () => {
        calls++;
        return jsonResponse({ Message: "Error: Calculator Data" }, 500);
      }) as typeof fetch,
    });
    await expect(c.calculateLinkedAmount({ amount: 1, code: 123, from_date: "2020-01-01", to_date: "2021-01-01" })).rejects.toThrow(
      /CBS calculator rejected this request/,
    );
    expect(calls).toBe(1); // not retried
  });
});

describe("transport behaviour", () => {
  const latest = { month: [{ code: 120010, name: "CPI", date: [{ year: 2026, month: 10, percent: -0.1, percentYear: 1.1, currBase: { baseDesc: "Average 2024", value: 105.2 }, prevBase: null }] }], quarter: null, paging: { current_page: 1, last_page: 1, total_items: 1 } };

  it("retries transient failures", async () => {
    let calls = 0;
    const c = new CbsClient({
      now: NOW,
      retryDelayMs: 0,
      fetch: (async () => {
        calls++;
        if (calls === 1) throw new TypeError("fetch failed");
        if (calls === 2) return new Response("Bad gateway", { status: 502 });
        return jsonResponse(latest);
      }) as typeof fetch,
    });
    const res = await c.getSeries([120010], { last: 1 });
    expect(res[0].points[0].value).toBe(105.2);
    expect(calls).toBe(3);
  });

  it("gives up after the configured retries", async () => {
    const c = new CbsClient({ now: NOW, retries: 1, retryDelayMs: 0, fetch: (async () => new Response("down", { status: 503 })) as typeof fetch });
    await expect(c.getSeries([120010], { last: 1 })).rejects.toBeInstanceOf(CbsApiError);
  });

  it("reports timeouts clearly", async () => {
    const c = new CbsClient({
      now: NOW,
      retries: 0,
      timeoutMs: 5,
      fetch: ((_: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch,
    });
    await expect(c.getSeries([120010], { last: 1 })).rejects.toThrow(/timed out after 5 ms/);
  });

  it("follows paging and merges pages", async () => {
    const pages: string[] = [];
    const page = (n: number, month: number) => ({
      month: [{ code: 120010, name: "CPI", date: [{ year: 2026, month, percent: 0, percentYear: 0, currBase: { baseDesc: "Average 2024", value: 100 + month }, prevBase: null }] }],
      quarter: null,
      paging: { current_page: n, last_page: 2, total_items: 2 },
    });
    const c = new CbsClient({
      now: NOW,
      fetch: (async (input: RequestInfo | URL) => {
        const u = new URL(String(input));
        pages.push(u.searchParams.get("Page") ?? "1");
        return jsonResponse(u.searchParams.get("Page") === "2" ? page(2, 1) : page(1, 2));
      }) as typeof fetch,
    });
    const [s] = await c.getSeries([120010], { start: { year: 2026, month: 1 } });
    expect(pages).toEqual(["1", "2"]);
    expect(s.points.map((p) => p.period)).toEqual(["2026-01", "2026-02"]); // sorted ascending
  });

  it("falls back to quarterly series", async () => {
    const c = new CbsClient({
      now: NOW,
      fetch: (async () =>
        jsonResponse({
          month: null,
          quarter: [{ code: 555, name: "Q", date: [{ year: 2026, quarter: 2, percent: 1, percentYear: 2, currBase: { baseDesc: "Average 2020", value: 110 }, prevBase: null }] }],
        })) as typeof fetch,
    });
    const [s] = await c.getSeries([555], { last: 1 });
    expect(s.frequency).toBe("quarterly");
    expect(s.points[0]).toMatchObject({ period: "2026-Q2", quarter: 2 });
  });

  it("caches responses and shares in-flight requests", async () => {
    const recorded: Recorded = { urls: [] };
    const c = client(recorded);
    await Promise.all([c.getLatestIndex(120010), c.getLatestIndex(120010)]);
    await c.getLatestIndex(120010);
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(1);
    expect(c.cacheSize).toBeGreaterThan(0);
    c.clearCache();
    expect(c.cacheSize).toBe(0);
  });

  it("can disable caching", async () => {
    const recorded: Recorded = { urls: [] };
    const c = new CbsClient({ fetch: fixtureFetch(recorded), now: NOW, cacheTtlMs: 0 });
    await c.getCpiSummary();
    await c.getCpiSummary();
    expect(recorded.urls.filter((u) => u.pathname.endsWith("/data/price"))).toHaveLength(2);
  });

  it("sends a descriptive User-Agent and JSON parameters", async () => {
    let seen: { url: URL; ua: string | null } | undefined;
    const c = new CbsClient({
      now: NOW,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen = { url: new URL(String(input)), ua: new Headers(init?.headers).get("user-agent") };
        return jsonResponse(latest);
      }) as typeof fetch,
    });
    await c.getSeries([120010, 120450], { last: 2, coefficients: true });
    expect(seen!.ua).toMatch(/^cbs-mcp\/\d+\.\d+\.\d+/);
    expect(Object.fromEntries(seen!.url.searchParams)).toMatchObject({ id: "120010,120450", last: "2", coef: "true", format: "json", download: "false" });
  });
});
