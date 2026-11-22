import { describe, expect, it } from "vitest";
import {
  addMonths,
  apiPeriod,
  calculatorDate,
  formatMonth,
  israelToday,
  knownIndexMonth,
  monthsBetween,
  parseDate,
  parseMonth,
  publicationDate,
} from "../src/lib/months.js";

describe("months", () => {
  it("parses and formats ISO months", () => {
    expect(parseMonth("2025-01")).toEqual({ year: 2025, month: 1 });
    expect(formatMonth({ year: 2025, month: 3 })).toBe("2025-03");
    expect(() => parseMonth("2025-13")).toThrow(/01-12/);
    expect(() => parseMonth("01-2025")).toThrow(/YYYY-MM/);
    expect(() => parseMonth("1949-05")).toThrow(/1951/);
  });

  it("formats API periods as MM-YYYY and calculator dates in US order", () => {
    expect(apiPeriod({ year: 2024, month: 11 })).toBe("11-2024");
    // The CBS calculator reads 01-06-2023 as 6 January 2023.
    expect(calculatorDate(parseDate("2023-01-06"))).toBe("01-06-2023");
  });

  it("validates calendar days", () => {
    expect(() => parseDate("2026-02-30")).toThrow(/no such calendar day/);
    expect(() => parseDate("2026/02/01")).toThrow(/YYYY-MM-DD/);
    expect(parseDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it("does month arithmetic across years", () => {
    expect(addMonths({ year: 2026, month: 1 }, -2)).toEqual({ year: 2025, month: 11 });
    expect(addMonths({ year: 2025, month: 12 }, 1)).toEqual({ year: 2026, month: 1 });
    expect(monthsBetween({ year: 2019, month: 11 }, { year: 2025, month: 11 })).toBe(72);
  });

  it("finds the known index like the official calculator", () => {
    // Recorded calculator answers: 2026-11-15 -> 2026-09, 2026-11-16 -> 2026-10, 2020-01-01 -> 2019-11.
    expect(formatMonth(knownIndexMonth(parseDate("2026-11-15")))).toBe("2026-09");
    expect(formatMonth(knownIndexMonth(parseDate("2026-11-16")))).toBe("2026-10");
    expect(formatMonth(knownIndexMonth(parseDate("2020-01-01")))).toBe("2019-11");
    expect(formatMonth(knownIndexMonth(parseDate("2023-06-01")))).toBe("2023-04");
  });

  it("estimates publication dates", () => {
    expect(publicationDate({ year: 2026, month: 10 })).toBe("2026-11-15");
    expect(publicationDate({ year: 2026, month: 12 })).toBe("2027-01-15");
  });

  it("uses the Israeli calendar day for today", () => {
    // 22:30 UTC on 21 Nov is already 22 Nov in Israel (UTC+2).
    expect(israelToday(new Date("2026-11-21T22:30:00Z"))).toEqual({ year: 2026, month: 11, day: 22 });
  });
});
