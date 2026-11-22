import { describe, expect, it } from "vitest";
import { CbsClient } from "../src/lib/cbs.js";
import { TtlCache } from "../src/lib/cache.js";
import { fixtureFetch, type Recorded } from "./helpers.js";

describe("TtlCache", () => {
  it("returns the cached value until the TTL expires", async () => {
    let now = 0;
    const cache = new TtlCache<number>(1000, 10, () => now);
    let calls = 0;
    const load = () => Promise.resolve(++calls);
    expect(await cache.getOrCreate("k", load)).toBe(1);
    now = 999;
    expect(await cache.getOrCreate("k", load)).toBe(1);
    now = 1000;
    expect(await cache.getOrCreate("k", load)).toBe(2);
  });

  it("shares one in-flight promise between concurrent callers", async () => {
    const cache = new TtlCache<string>(1000);
    let calls = 0;
    const load = () => new Promise<string>((resolve) => setTimeout(() => resolve(`v${++calls}`), 5));
    const [a, b] = await Promise.all([cache.getOrCreate("k", load), cache.getOrCreate("k", load)]);
    expect([a, b, calls]).toEqual(["v1", "v1", 1]);
  });

  it("never caches failures", async () => {
    const cache = new TtlCache<string>(1000);
    await expect(cache.getOrCreate("k", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(cache.size).toBe(0);
    expect(await cache.getOrCreate("k", () => Promise.resolve("ok"))).toBe("ok");
  });

  it("evicts the oldest entry when full and is a no-op when the TTL is 0", async () => {
    const cache = new TtlCache<number>(1000, 2);
    for (const key of ["a", "b", "c"]) await cache.getOrCreate(key, () => Promise.resolve(1));
    expect(cache.size).toBe(2);
    let calls = 0;
    const off = new TtlCache<number>(0);
    await off.getOrCreate("k", () => Promise.resolve(++calls));
    await off.getOrCreate("k", () => Promise.resolve(++calls));
    expect([calls, off.size]).toEqual([2, 0]);
  });
});

describe("CbsClient cache TTLs", () => {
  it("keeps the catalog for 12 hours but refreshes index data after 5 minutes", async () => {
    const clock = { t: Date.parse("2026-11-22T08:00:00Z") };
    const recorded: Recorded = { urls: [] };
    const cbs = new CbsClient({ fetch: fixtureFetch(recorded), now: () => new Date(clock.t) });
    const count = (part: string) => recorded.urls.filter((u) => u.pathname.includes(part)).length;

    await cbs.getCpiSummary();
    expect([count("/data/price"), count("/catalog/tree")]).toEqual([1, 2]);

    clock.t += 4 * 60_000;
    await cbs.getCpiSummary();
    expect([count("/data/price"), count("/catalog/tree")]).toEqual([1, 2]);

    clock.t += 2 * 60_000; // 6 minutes: data expired, catalog still fresh
    await cbs.getCpiSummary();
    expect([count("/data/price"), count("/catalog/tree")]).toEqual([2, 2]);

    clock.t += 12 * 60 * 60_000;
    await cbs.getCpiSummary();
    expect([count("/data/price"), count("/catalog/tree")]).toEqual([3, 4]);
  });
});
