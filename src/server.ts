import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CbsClient, MAX_COMPARE_CODES, VERSION, type CbsClientOptions } from "./lib/cbs.js";
import { CPI_CODE, CPI_GROUP_CODES, FEATURED_INDICES } from "./lib/featured.js";

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value as Record<string, unknown>,
});

const fail = (err: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
});

function safe<A>(fn: (args: A) => unknown | Promise<unknown>) {
  return async (args: A) => {
    try {
      return json(await fn(args));
    } catch (err) {
      return fail(err);
    }
  };
}

const code = z.number().int().min(1000).max(9_999_999).describe("CBS index code, e.g. 120010 for the headline CPI (find codes with search_indices)");
const month = (what: string) => z.string().regex(/^\d{4}-\d{2}$/, "expected YYYY-MM").describe(what);
const isoDate = (what: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD").describe(what);

const resource = (uri: URL, value: unknown) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(value, null, 2) }],
});

/**
 * Build the MCP server. Pass client options, or an existing CbsClient to share
 * its response cache across server instances (the stateless HTTP transport does this).
 */
export function createServer(options: CbsClientOptions | CbsClient = {}): McpServer {
  const server = new McpServer({ name: "cbs-mcp", version: VERSION });
  const cbs = options instanceof CbsClient ? options : new CbsClient(options);

  server.registerTool(
    "list_chapters",
    {
      title: "List CBS price-index chapters",
      description:
        "List the chapters of the Israel Central Bureau of Statistics price-index catalog (consumer prices, housing, producer prices, construction/road/agriculture/bus input prices...) with English and Hebrew names, each chapter's main index code and its subjects with index counts.",
      inputSchema: {},
    },
    safe(() => cbs.listChapters()),
  );

  server.registerTool(
    "search_indices",
    {
      title: "Search CBS price indices",
      description:
        "Search ~1,350 CBS price indices by English or Hebrew text (e.g. 'rent', 'שכר דירה', 'electricity', 'תשומות בנייה', 'cpi') or by numeric code. Returns codes with English/Hebrew names, chapter and subject, frequency (monthly/quarterly), first month with data and whether the series is still published. Discontinued series are hidden unless include_inactive is true.",
      inputSchema: {
        query: z.string().min(1).describe("Free text in English or Hebrew, or an index code"),
        chapter: z.string().optional().describe("Optional chapter id from list_chapters, e.g. 'a' (consumer prices) or 'c' (residential building inputs)"),
        limit: z.number().int().min(1).max(100).optional().describe("Max results (default 20)"),
        include_inactive: z.boolean().optional().describe("Include discontinued series (default false)"),
      },
    },
    safe(({ query, chapter, limit, include_inactive }: { query: string; chapter?: string; limit?: number; include_inactive?: boolean }) =>
      cbs.searchIndices(query, { chapter, limit, include_inactive }),
    ),
  );

  server.registerTool(
    "get_latest_index",
    {
      title: "Latest value of a CBS index",
      description:
        "Get the latest published value of a CBS price index with its base (e.g. 'Average 2024'), the monthly and 12-month percent change as published, the approximate publication date (CBS publishes month M on the 15th of M+1 at 18:30; the two-month dwelling price indices on the 15th of M+3) and the most recent observations. change_over_window_pct is chain-linked, so it stays correct across base changes.",
      inputSchema: {
        code: code.default(CPI_CODE),
        periods: z.number().int().min(1).max(120).optional().describe("How many recent observations to return (default 13)"),
      },
    },
    safe(({ code, periods }: { code: number; periods?: number }) => cbs.getLatestIndex(code, periods ?? 13)),
  );

  server.registerTool(
    "get_index_history",
    {
      title: "CBS index history (chain-linked)",
      description:
        "Monthly (or quarterly) history of a CBS index between two months. Every observation is returned as published plus a rebased_value on the latest base, giving one continuous series across CBS base changes. Also returns the chain-linked change_pct, annualized_pct, min/max and the base changes (with chaining coefficients) inside the range. Up to 360 observations are listed; statistics always cover the full range.",
      inputSchema: {
        code: code.default(CPI_CODE),
        start_month: month("First month, YYYY-MM"),
        end_month: month("Last month, YYYY-MM. Defaults to the latest published").optional(),
      },
    },
    safe(({ code, start_month, end_month }: { code: number; start_month: string; end_month?: string }) =>
      cbs.getHistory(code, start_month, end_month),
    ),
  );

  server.registerTool(
    "compare_indices",
    {
      title: "Compare CBS indices over a period",
      description: `Compare how up to ${MAX_COMPARE_CODES} monthly CBS indices changed between two months (chain-linked, so base changes are handled), ranked from fastest to slowest rising, with annualized rates for periods of a year or more. Defaults to the CPI and its 10 main consumption groups. Codes without data for both months are listed under missing.`,
      inputSchema: {
        codes: z.array(code).min(1).max(MAX_COMPARE_CODES).optional().describe("Index codes. Defaults to the CPI and its main groups"),
        start_month: month("Start month, YYYY-MM"),
        end_month: month("End month, YYYY-MM. Defaults to the latest published").optional(),
      },
    },
    safe(({ codes, start_month, end_month }: { codes?: number[]; start_month: string; end_month?: string }) =>
      cbs.compareIndices(codes ?? [CPI_CODE, ...CPI_GROUP_CODES], start_month, end_month),
    ),
  );

  server.registerTool(
    "get_cpi_summary",
    {
      title: "Israeli CPI summary (latest month)",
      description:
        "One-call snapshot of the latest Israeli Consumer Price Index (מדד המחירים לצרכן): headline value, monthly and 12-month inflation, core measures (excluding fruit/vegetables/housing, excluding energy) and the main consumption groups (food, housing, transport, health...), with the fastest-rising and falling groups year over year.",
      inputSchema: {},
    },
    safe(() => cbs.getCpiSummary()),
  );

  server.registerTool(
    "get_annual_changes",
    {
      title: "Annual inflation by year (שיעור אינפלציה שנתי)",
      description:
        "Year-by-year change of a CBS index, e.g. Israel's annual inflation rate for each of the last 10 years. For every year: December-over-December change (Q4-over-Q4 for quarterly series; year-to-date through the latest month for the current year), the 12-month change exactly as published by CBS, and the change of the annual average. Chain-linked across base changes. Summary: cumulative and average annual change, highest and lowest year. For the headline CPI (120010) each year is also checked against the Bank of Israel 1%-3% target range. Works for any index, e.g. 40010 home prices or 200010 residential building inputs.",
      inputSchema: {
        code: code.default(CPI_CODE),
        start_year: z.number().int().min(1951).max(2100).optional().describe("First year (default: 9 years before end_year)"),
        end_year: z.number().int().min(1951).max(2100).optional().describe("Last year (default: the current year, shown year-to-date)"),
      },
    },
    safe(({ code, start_year, end_year }: { code: number; start_year?: number; end_year?: number }) =>
      cbs.getAnnualChanges(code, start_year, end_year),
    ),
  );

  server.registerTool(
    "calculate_linked_amount",
    {
      title: "Index-linkage calculator (הצמדה למדד)",
      description:
        "Adjust an amount by a CBS index between two points in time, e.g. rent, alimony, a contractor payment or a loan balance linked to the CPI or to the residential building inputs index (200010). Two methods: (1) from_month/to_month — the actual index of those months (מדד בגין), computed from published values and CBS chaining coefficients, in either direction; (2) from_date/to_date — the index known on each date (המדד הידוע: month M is known from the 16th of M+1), via the official CBS calculator. no_decrease keeps the original amount when the index fell (a common contract floor). Returns the linked amount, factor, change_pct, both index values with bases and the chaining coefficient.",
      inputSchema: {
        amount: z.number().finite().describe("Amount to adjust, e.g. 5000"),
        code: code.default(CPI_CODE).optional(),
        from_month: month("Base index month, YYYY-MM (method 1)").optional(),
        to_month: month("Target index month, YYYY-MM (method 1). Defaults to the latest published").optional(),
        from_date: isoDate("Base date, YYYY-MM-DD (method 2)").optional(),
        to_date: isoDate("Target date, YYYY-MM-DD (method 2). Defaults to today; future dates are rejected").optional(),
        no_decrease: z.boolean().optional().describe("Never return less than the original amount (index floor). Default false"),
      },
    },
    safe((args: { amount: number; code?: number; from_month?: string; to_month?: string; from_date?: string; to_date?: string; no_decrease?: boolean }) =>
      cbs.calculateLinkedAmount(args),
    ),
  );

  server.registerTool(
    "calculate_linked_schedule",
    {
      title: "Linked payment schedule (לוח תשלומים צמוד מדד)",
      description:
        "Build an index-linked payment schedule: `payments` payments of `amount` every `interval_months` from `start_date` — monthly rent, quarterly instalments to a contractor linked to the residential building inputs index (200010), alimony, a linked loan — each adjusted from one base index to the index known on its payment date (המדד הידוע: month M is known from the 16th of M+1), chain-linked across CBS base changes. The base is either base_month (the base index month written in the contract) or base_date (e.g. the signing date: the index known on it). Returns every payment with its index month and value, factor, linked amount and linkage differential (הפרשי הצמדה), plus totals; payments whose index is not published yet are marked estimated and use the latest published index. no_decrease applies a contract-style floor at the base amount. One API request.",
      inputSchema: {
        amount: z.number().finite().describe("Base amount of each payment, e.g. 6000 (monthly rent)"),
        code: code.default(CPI_CODE).optional(),
        base_month: month("Base index month, YYYY-MM (use this or base_date)").optional(),
        base_date: isoDate("Base date, YYYY-MM-DD, e.g. the contract signing date; the index known on it is the base (use this or base_month)").optional(),
        start_date: isoDate("Date of the first payment, YYYY-MM-DD"),
        payments: z.number().int().min(1).max(360).describe("Number of payments"),
        interval_months: z.number().int().min(1).max(12).optional().describe("Months between payments: 1 monthly (default), 3 quarterly, 12 yearly"),
        no_decrease: z.boolean().optional().describe("Never pay less than the base amount (index floor). Default false"),
      },
    },
    safe(
      (args: {
        amount: number;
        code?: number;
        base_month?: string;
        base_date?: string;
        start_date: string;
        payments: number;
        interval_months?: number;
        no_decrease?: boolean;
      }) => cbs.calculateLinkedSchedule(args),
    ),
  );

  server.registerTool(
    "calculate_real_change",
    {
      title: "Real vs nominal change (שינוי ריאלי)",
      description:
        "Did an amount keep up with inflation? Give amounts observed in different months — a salary over the years, rent paid, the price of a product, a flat's purchase and sale price — and get each one in prices of one reference month (default: the latest published CPI), the nominal change, inflation and real change between consecutive values and since the first, compound annual nominal/inflation/real rates (spans of 12+ months), whether the last value kept up with inflation, the amount it needed to keep up (the first amount linked) and the gap. Uses the actual index of each month (מדד בגין), chain-linked across CBS base changes and the 1985 rescale; data from 1951. Any monthly index works (e.g. 40010 owner-occupied housing or 200010 building inputs instead of the CPI). One API request.",
      inputSchema: {
        values: z
          .array(
            z.object({
              month: month("Month of the amount, YYYY-MM"),
              amount: z.number().positive().finite().describe("Nominal amount in that month, e.g. a gross monthly salary"),
              label: z.string().max(80).optional().describe("Optional label, e.g. 'first job' or 'contract 2021'"),
            }),
          )
          .min(2)
          .max(120)
          .describe("2-120 amounts with their months, in any order (each month once)"),
        code: code.default(CPI_CODE).optional(),
        in_prices_of: month("Express real amounts in prices of this month, YYYY-MM. Defaults to the latest published index").optional(),
      },
    },
    safe((args: { values: { month: string; amount: number; label?: string }[]; code?: number; in_prices_of?: string }) => cbs.calculateRealChange(args)),
  );

  server.registerTool(
    "get_dwelling_prices",
    {
      title: "Dwelling prices by district (מדד מחירי דירות)",
      description:
        "The CBS dwelling price index (מדד מחירי דירות) for one period in one call: the national index (40010), new dwellings (70000) and the six districts (Jerusalem, North, Haifa, Center, Tel Aviv, South), each with its value, the change vs the previous period as published and the 12-month change (CBS publishes none for districts, so theirs is computed from the index values), districts ranked by 12-month change with the highest and lowest. Optional `since` adds the chain-linked change and annualized rate since an earlier period, e.g. how much Tel Aviv prices rose since 2018. The index is bi-monthly: the value labelled month M covers transactions in M and M+1 and is published on the 15th of M+3; the 3 most recent values are provisional (flagged). Districts start in 2017-10, new dwellings in 2018-11 (as served by the API), the national index in 1994. One API request (two for periods before 2018-11).",
      inputSchema: {
        period: month("Period label YYYY-MM as used by CBS (the first month of the two-month window, e.g. 2026-08 = August–September 2026). Defaults to the latest published").optional(),
        since: month("Also compute the change since this period label, YYYY-MM (e.g. 2018-01)").optional(),
      },
    },
    safe((args: { period?: string; since?: string }) => cbs.getDwellingPrices(args)),
  );


  server.registerTool(
    "get_housing_services",
    {
      title: "Rent and housing services in the CPI (דיור ושכר דירה)",
      description:
        "Rent and housing services inside the Israeli CPI for one month, in one call: the CPI housing group (120450, דיור), its components — rent (120460, שכר דירה), owned dwellings' services (120490, the imputed rent of owner-occupied homes) and other housing expenses (120510) — and dwellings maintenance (120520: electricity, gas, water, repairs), next to the headline CPI. Each series has its value, monthly change, 12-month change and vs_cpi_12m_pp (its 12-month change minus the CPI's, in percentage points); rent_minus_owned_12m_pp compares rent with owner-occupied housing. Optional `since` adds the chain-linked change since an earlier month and its gap to the CPI. CPI housing is the cost of housing services, not the price of buying a flat (that is get_dwelling_prices). Series start in 1983-01; changes are chain-linked across base changes and the January 1985 division by 100. One API request.",
      inputSchema: {
        month: month("Month YYYY-MM to report. Defaults to the latest published CPI month").optional(),
        since: month("Also compute the chain-linked change since this month, YYYY-MM (e.g. 2020-01)").optional(),
      },
    },
    safe((args: { month?: string; since?: string }) => cbs.getHousingServices(args)),
  );

  server.registerResource(
    "chapters",
    "cbs://chapters",
    {
      title: "CBS price-index chapters",
      description: "Chapters and subjects of the CBS price-index catalog in English and Hebrew.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, await cbs.listChapters()),
  );

  server.registerResource(
    "featured",
    "cbs://featured",
    {
      title: "Frequently used indices",
      description: "Hand-picked CBS indices (CPI, core CPI, housing, construction inputs...) with codes and what each is used for. No network request.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, { indices: FEATURED_INDICES }),
  );

  server.registerResource(
    "cpi-latest",
    "cbs://cpi/latest",
    {
      title: "Latest CPI summary",
      description: "Latest Israeli CPI with monthly/12-month inflation and the main consumption groups.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, await cbs.getCpiSummary()),
  );

  server.registerResource(
    "cpi-annual",
    "cbs://cpi/annual",
    {
      title: "Annual CPI inflation, last 10 years",
      description: "Israel's December-over-December CPI inflation for the last 10 years (current year to date) against the Bank of Israel 1%-3% target.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, await cbs.getAnnualChanges(CPI_CODE)),
  );

  server.registerResource(
    "dwellings-latest",
    "cbs://dwellings/latest",
    {
      title: "Latest dwelling prices by district",
      description: "The latest dwelling price index (מדד מחירי דירות): national, new dwellings and the six districts with their period and 12-month changes.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, await cbs.getDwellingPrices()),
  );


  server.registerResource(
    "housing-latest",
    "cbs://housing/latest",
    {
      title: "Latest rent and housing services in the CPI",
      description: "The latest CPI housing group (דיור) with rent, owned dwellings' services, other housing expenses and dwellings maintenance, compared with the headline CPI.",
      mimeType: "application/json",
    },
    async (uri) => resource(uri, await cbs.getHousingServices()),
  );

  server.registerResource(
    "index",
    new ResourceTemplate("cbs://index/{code}", {
      list: async () => ({
        resources: FEATURED_INDICES.map((f) => ({ uri: `cbs://index/${f.code}`, name: `${f.name} (${f.code})`, mimeType: "application/json" })),
      }),
      complete: {
        code: (value) => FEATURED_INDICES.map((f) => String(f.code)).filter((c) => c.startsWith(value)),
      },
    }),
    {
      title: "Latest values of an index",
      description: "Latest value and last 13 observations of any CBS index by code.",
      mimeType: "application/json",
    },
    async (uri, { code }) => {
      const n = Number(Array.isArray(code) ? code[0] : code);
      if (!Number.isInteger(n)) throw new Error(`Invalid index code: ${code}`);
      return resource(uri, await cbs.getLatestIndex(n));
    },
  );

  return server;
}
