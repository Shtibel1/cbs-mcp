import { describe, expect, it } from "vitest";
import { buildCatalog, normalizeText, searchCatalog, type RawTree } from "../src/lib/catalog.js";
import { fixtureJson, recordedFile } from "./helpers.js";

const en = fixtureJson<RawTree>(recordedFile("/index/catalog/tree?lang=en&format=json&download=false"));
const he = fixtureJson<RawTree>(recordedFile("/index/catalog/tree?lang=he&format=json&download=false"));
const catalog = buildCatalog(en, he);

describe("catalog", () => {
  it("merges the English and Hebrew trees", () => {
    expect(catalog.chapters).toHaveLength(11); // CBS lists chapter "ba" twice; it is folded
    expect(catalog.indices).toHaveLength(1347); // unique codes out of 1,685 listings
    const cpi = catalog.byCode.get(120010)!;
    expect(cpi).toMatchObject({
      name: "Consumer Price Index - General",
      name_he: "מדד המחירים לצרכן - כללי",
      chapter_id: "a",
      frequency: "monthly",
      available_from: "1951-09",
      active: true,
      level: 1,
    });
    expect(catalog.chapters.find((c) => c.id === "c")).toMatchObject({ main_code: 200010, name_he: "מדד מחירי תשומה בבנייה למגורים" });
  });

  it("marks discontinued series as inactive", () => {
    expect(catalog.byCode.get(140010)).toMatchObject({ active: false, frequency: "quarterly", available_from: null });
  });

  it("normalizes Hebrew niqqud, geresh and case", () => {
    expect(normalizeText("מַדָּד")).toBe("מדד");
    expect(normalizeText("צ׳ק  CPI!")).toBe("צק cpi");
  });

  it("searches in Hebrew", () => {
    const [first] = searchCatalog(catalog, "שכר דירה");
    expect(first.code).toBe(120460);
    expect(first.name).toBe("Rent");
  });

  it("searches in English and ranks names above context", () => {
    const hits = searchCatalog(catalog, "electricity", { limit: 50 });
    expect(hits.length).toBeGreaterThan(3);
    expect(hits.every((h) => /electricity/i.test(h.name))).toBe(true);
  });

  it("resolves aliases and numeric codes", () => {
    expect(searchCatalog(catalog, "cpi")[0].code).toBe(120010);
    expect(searchCatalog(catalog, "תשומות בנייה")[0].code).toBe(200010);
    expect(searchCatalog(catalog, "200010")).toHaveLength(1);
    expect(searchCatalog(catalog, "999999")).toEqual([]);
    expect(searchCatalog(catalog, "  ")).toEqual([]);
  });

  it("filters by chapter, hides inactive series and honours the limit", () => {
    const hits = searchCatalog(catalog, "electricity", { chapter: "c" });
    expect(hits.map((h) => h.code).sort()).toEqual([201320, 655025]);
    expect(hits.every((h) => h.chapter_id === "c")).toBe(true);
    expect(searchCatalog(catalog, "food", { limit: 3 })).toHaveLength(3);
    expect(searchCatalog(catalog, "food", { limit: 100 }).some((h) => h.code === 140010)).toBe(false);
    expect(searchCatalog(catalog, "food", { limit: 100, includeInactive: true }).some((h) => h.code === 140010)).toBe(true);
  });
});
