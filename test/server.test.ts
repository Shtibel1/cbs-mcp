import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { NOW, fixtureFetch, noNetwork } from "./helpers.js";

async function connect(fetchImpl: typeof fetch = fixtureFetch()) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer({ fetch: fetchImpl, now: NOW, retryDelayMs: 0 }).connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

const text = (res: { content?: unknown }) => (res.content as Array<{ text: string }>)[0].text;

describe("MCP server", () => {
  it("lists all tools with real descriptions", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "calculate_linked_amount",
      "calculate_linked_schedule",
      "calculate_real_change",
      "compare_indices",
      "get_annual_changes",
      "get_cpi_summary",
      "get_dwelling_prices",
      "get_housing_services",
      "get_index_history",
      "get_latest_index",
      "list_chapters",
      "search_indices",
    ]);
    expect(tools.every((t) => (t.description ?? "").length > 80)).toBe(true);
  });

  it("search_indices finds Hebrew queries", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "search_indices", arguments: { query: "שכר דירה", limit: 3 } });
    expect(res.isError).toBeFalsy();
    expect((res.structuredContent as { results: { code: number }[] }).results[0].code).toBe(120460);
  });

  it("get_latest_index defaults to the CPI", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_latest_index", arguments: {} });
    expect(res.structuredContent).toMatchObject({ code: 120010, latest: { period: "2026-10", value: 105.2 } });
    expect(text(res)).toContain('"base": "Average 2024"');
  });

  it("get_index_history returns base changes", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_index_history", arguments: { start_month: "2023-01", end_month: "2026-10" } });
    expect((res.structuredContent as { base_changes: unknown[] }).base_changes).toHaveLength(1);
  });

  it("calculate_real_change works through MCP and validates its schema", async () => {
    const client = await connect();
    const res = await client.callTool({
      name: "calculate_real_change",
      arguments: { values: [{ month: "2015-01", amount: 10000 }, { month: "2026-10", amount: 18000 }] },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ code: 120010, summary: { inflation_pct: 20.84, real_change_pct: 48.95, kept_up_with_inflation: true } });
    const bad = await client.callTool({ name: "calculate_real_change", arguments: { values: [{ month: "2015-01", amount: -5 }, { month: "2026-10", amount: 1 }] } });
    expect(bad.isError).toBe(true);
  });

  it("get_dwelling_prices ranks districts through MCP and validates its schema", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_dwelling_prices", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ period: { period: "2026-08" }, national: { change_12m_pct: -1.5 }, lowest_12m: { name: "Tel Aviv" } });
    const bad = await client.callTool({ name: "get_dwelling_prices", arguments: { period: "08/2026" } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/YYYY-MM/);
  });

  it("get_housing_services returns rent and housing services through MCP and validates its schema", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_housing_services", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ period: "2026-11", housing: { change_12m_pct: 4.1 }, rent_minus_owned_12m_pp: -0.8 });
    const bad = await client.callTool({ name: "get_housing_services", arguments: { month: "11/2026" } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/YYYY-MM/);
  });

  it("calculate_linked_amount works through MCP", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "calculate_linked_amount", arguments: { amount: 100, from_month: "2019-11", to_month: "2025-11" } });
    expect(res.structuredContent).toMatchObject({ linked_amount: 117.25, method: "index_months" });
  });

  it("calculate_linked_schedule returns payments and totals through MCP", async () => {
    const client = await connect();
    const res = await client.callTool({
      name: "calculate_linked_schedule",
      arguments: { amount: 6000, base_date: "2025-06-10", start_date: "2025-07-01", payments: 24 },
    });
    expect(res.isError).toBeFalsy();
    const out = res.structuredContent as { payments: { status: string }[]; totals: { linked: number }; base: { period: string } };
    expect(out.base.period).toBe("2025-04");
    expect(out.payments).toHaveLength(24);
    expect(out.payments.filter((p) => p.status === "estimated")).toHaveLength(6);
    expect(out.totals.linked).toBe(145868.09);
    const bad = await client.callTool({ name: "calculate_linked_schedule", arguments: { amount: 1, start_date: "2026-01-01", payments: 2 } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/base_month .* or base_date/);
  });

  it("compare_indices and get_cpi_summary return structured data", async () => {
    const client = await connect();
    const cmp = await client.callTool({
      name: "compare_indices",
      arguments: { codes: [120010, 120030, 110045, 110050, 120450, 121320, 121230, 120850], start_month: "2025-10", end_month: "2026-10" },
    });
    expect((cmp.structuredContent as { ranked: unknown[] }).ranked).toHaveLength(8);
    const sum = await client.callTool({ name: "get_cpi_summary", arguments: {} });
    expect(sum.structuredContent).toMatchObject({ period: "2026-10", headline: { yoy_pct: 1.1 } });
  });

  it("compare_indices defaults to the CPI and its main groups", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "compare_indices", arguments: { start_month: "2025-10", end_month: "2026-10" } });
    const out = res.structuredContent as { ranked: { code: number }[]; missing: unknown[] };
    expect(out.ranked).toHaveLength(11);
    expect(out.missing).toEqual([]);
    expect(out.ranked[0].code).toBe(120450);
  });

  it("reports errors as tool errors, not protocol errors", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "calculate_linked_amount", arguments: { amount: 1, from_date: "2026-01-01", to_date: "2027-01-01" } });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/future/);
  });

  it("rejects malformed arguments via the schema", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_index_history", arguments: { start_month: "2023/01" } });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/YYYY-MM/);
  });

  it("serves resources", async () => {
    const client = await connect();
    const { resources } = await client.listResources();
    const uris = resources.map((r) => r.uri);
    expect(uris).toEqual(expect.arrayContaining(["cbs://chapters", "cbs://featured", "cbs://cpi/latest", "cbs://cpi/annual", "cbs://dwellings/latest", "cbs://housing/latest", "cbs://index/120010"]));
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toContain("cbs://index/{code}");

    const featured = await client.readResource({ uri: "cbs://featured" });
    expect(JSON.parse((featured.contents[0] as { text: string }).text).indices.length).toBeGreaterThanOrEqual(10);
    const idx = await client.readResource({ uri: "cbs://index/120010" });
    expect(JSON.parse((idx.contents[0] as { text: string }).text).latest.value).toBe(105.2);
    const cpi = await client.readResource({ uri: "cbs://cpi/latest" });
    expect(JSON.parse((cpi.contents[0] as { text: string }).text).period).toBe("2026-10");
    const annual = await client.readResource({ uri: "cbs://cpi/annual" });
    const table = JSON.parse((annual.contents[0] as { text: string }).text);
    expect(table.years.map((y: { year: number }) => y.year)).toEqual([2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    expect(table.target_band).toMatchObject({ low: 1, high: 3 });
    const dwellings = await client.readResource({ uri: "cbs://dwellings/latest" });
    expect(JSON.parse((dwellings.contents[0] as { text: string }).text).districts).toHaveLength(6);
    const housing = await client.readResource({ uri: "cbs://housing/latest" });
    expect(JSON.parse((housing.contents[0] as { text: string }).text).components).toHaveLength(3);
  });

  it("featured resource works offline and completes index codes", async () => {
    const client = await connect(noNetwork);
    await expect(client.readResource({ uri: "cbs://featured" })).resolves.toBeTruthy();
    const res = await client.complete({ ref: { type: "ref/resource", uri: "cbs://index/{code}" }, argument: { name: "code", value: "2000" } });
    expect(res.completion.values).toEqual(["200010"]);
  });

  it("get_annual_changes returns structured yearly rows and validates years", async () => {
    const client = await connect();
    const res = await client.callTool({ name: "get_annual_changes", arguments: { code: 40010, start_year: 2020, end_year: 2025 } });
    expect(res.isError).toBeFalsy();
    const out = res.structuredContent as { years: { year: number; change_pct: number }[]; summary: { highest: { year: number } } };
    expect(out.years).toHaveLength(6);
    expect(out.summary.highest.year).toBe(2022);
    const bad = await client.callTool({ name: "get_annual_changes", arguments: { start_year: 2026, end_year: 2020 } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/start_year must not be after end_year/);
  });
});
