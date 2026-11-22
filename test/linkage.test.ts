import { describe, expect, it } from "vitest";
import { baseChanges, link, linkAmount, rebaseToLatest, valueOnBase, type IndexPoint } from "../src/lib/linkage.js";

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
