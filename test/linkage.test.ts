import { describe, expect, it } from "vitest";
import { baseChanges, continuousSeries, link, linkAmount, linkInSeries, rebaseToLatest, valueOnBase, type IndexPoint } from "../src/lib/linkage.js";

// Real CPI observations (values and coefficients as published by CBS).
const nov2019: IndexPoint = { period: "2019-11", year: 2019, month: 11, value: 100.8, base: "Average 2018", percent_change: -0.3, percent_change_yoy: 0.3 };
const dec2024: IndexPoint = {
  period: "2024-12", year: 2024, month: 12, value: 108.4, base: "Average 2022", percent_change: -0.3, percent_change_yoy: 3.2,
  prev_bases: [
    { base: "Average 2020", value: 114.7956, coefficient: 1.059 },
    { base: "Average 2018", value: 115.1399868, coefficient: 1.003 },
  ],
};
const jan2025: IndexPoint = {
  period: "2025-01", year: 2025, month: 1, value: 101.5, base: "Average 2024", percent_change: 0.6, percent_change_yoy: 3.8,
  prev_bases: [
    { base: "Average 2022", value: 109.011, coefficient: 1.074 },
    { base: "Average 2020", value: 115.442649, coefficient: 1.059 },
    { base: "Average 2018", value: 115.788976947, coefficient: 1.003 },
  ],
};

describe("linkage", () => {
  it("reads values on older bases", () => {
    expect(valueOnBase(jan2025, "Average 2024")).toBe(101.5);
    expect(valueOnBase(jan2025, "Average 2022")).toBe(109.011);
    expect(valueOnBase(jan2025, "Average 1993")).toBeUndefined();
  });

  it("links across a base change with the chaining coefficient", () => {
    const l = link(dec2024, jan2025);
    expect(l.common_base).toBe("Average 2022");
    expect(l.chaining_coefficient).toBeCloseTo(1.074, 9);
    expect((l.ratio - 1) * 100).toBeCloseTo(0.5636, 3);
  });

  it("links across several base changes in both directions", () => {
    const fwd = link(nov2019, jan2025);
    expect(fwd.chaining_coefficient).toBeCloseTo(1.074 * 1.059 * 1.003, 9);
    const back = link(jan2025, nov2019);
    expect(back.ratio * fwd.ratio).toBeCloseTo(1, 12);
    expect(back.common_base).toBe("Average 2018");
  });

  it("is a plain ratio on the same base", () => {
    const a = { ...jan2025, prev_bases: undefined };
    const b = { ...a, period: "2025-02", value: 102.0 };
    expect(link(a, b).ratio).toBeCloseTo(102 / 101.5, 12);
    expect(link(a, b).chaining_coefficient).toBeCloseTo(1, 12);
  });

  it("refuses to link when no coefficient is known", () => {
    const bare = { ...jan2025, prev_bases: undefined };
    expect(() => link(nov2019, bare)).toThrow(/no chaining coefficient/);
  });

  it("rebases a series onto the latest base and reports base changes", () => {
    const { base, values } = rebaseToLatest([dec2024, jan2025]);
    expect(base).toBe("Average 2024");
    expect(values[1]).toBe(101.5);
    expect(values[0]).toBeCloseTo(108.4 / 1.074, 9);
    expect(baseChanges([dec2024, jan2025])).toEqual([
      { period: "2025-01", from_base: "Average 2022", to_base: "Average 2024", coefficient: 1.074 },
    ]);
    expect(rebaseToLatest([])).toEqual({ base: "", values: [] });
  });

  it("applies an index floor only when the index fell", () => {
    expect(linkAmount(1000, 0.99, true)).toEqual({ result: 1000, floor_applied: true });
    expect(linkAmount(1000, 0.99, false).result).toBeCloseTo(990, 9);
    expect(linkAmount(1000, 1.02, true)).toEqual({ result: 1020, floor_applied: false });
  });
});

describe("scale breaks (the CPI's January 1985 division by 100)", () => {
  // Real CPI observations: the base label stays "Average 1980" while values drop 100-fold.
  const pt = (period: string, value: number, pct: number, prev?: number): IndexPoint => {
    const [y, mo] = period.split("-").map(Number);
    const p: IndexPoint = { period, year: y, month: mo, value, base: prev === undefined ? "Average 1980" : "Average 1985", percent_change: pct, percent_change_yoy: null };
    if (prev !== undefined) p.prev_bases = [{ base: "Average 1980", value: prev, coefficient: 225 }];
    return p;
  };
  const pts = [pt("1984-11", 10367.4, 19.5), pt("1984-12", 10754.8, 3.7), pt("1985-01", 113.2, 5.3)];
  const pts86 = [pt("1985-12", 306.7, 1.3), pt("1986-01", 134.5, -1.3, 30262.5)];

  it("detects and repairs breaks, snapping factors to powers of ten", () => {
    const naive = rebaseToLatest(pts).values;
    expect(naive[2] / naive[1]).toBeLessThan(0.02); // a -99% "month"
    const { values, scale_breaks } = continuousSeries(pts);
    expect(scale_breaks).toEqual([{ period: "1985-01", factor: 0.01 }]);
    expect(values[2] / values[1]).toBeCloseTo(1.0525, 3); // published: +5.3%
    expect(values[1] / values[0]).toBeCloseTo(1.0374, 3); // untouched: +3.7%
    // The chaining coefficient into "Average 1985" was published on the pre-1985 scale.
    const next = continuousSeries(pts86);
    expect(next.scale_breaks).toEqual([{ period: "1986-01", factor: 100 }]);
    expect(next.values[1] / next.values[0]).toBeCloseTo(0.9867, 3); // published: -1.3%
  });

  it("only compares consecutive periods", () => {
    // 1984-12 -> 1985-12 with no months in between: no published step to check against.
    expect(continuousSeries([pts[1], pt("1985-12", 306.7, 1.3)]).scale_breaks).toEqual([]);
  });

  it("leaves ordinary series untouched", () => {
    const res = continuousSeries([dec2024, jan2025]);
    expect(res.scale_breaks).toEqual([]);
    expect(res.values).toEqual(rebaseToLatest([dec2024, jan2025]).values);
    expect(linkInSeries([dec2024, jan2025], dec2024, jan2025)).toEqual(link(dec2024, jan2025));
  });

  it("links across a break", () => {
    // Dec 1984 -> Jan 1985: CBS published +5.3%; a plain link says -99%.
    expect(link(pts[1], pts[2]).ratio).toBeLessThan(0.02);
    const l = linkInSeries(pts, pts[1], pts[2]);
    expect((l.ratio - 1) * 100).toBeCloseTo(5.26, 2); // 113.2 / 107.548
    expect(l.chaining_coefficient).toBeCloseTo(100, 6);
  });
});
