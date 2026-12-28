# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.6.0] - 2026-12-28

### Added

- `get_housing_services` tool (דיור ושכר דירה): rent and housing services inside the CPI for one month — the CPI housing group (`120450`), its components rent (`120460`), owned dwellings' services (`120490`, the imputed rent of owner-occupied homes) and other housing expenses (`120510`), plus dwellings maintenance (`120520`), next to the headline CPI. Each series has its value, monthly change, 12-month change and `vs_cpi_12m_pp` (its 12-month change minus the CPI's, in percentage points); `rent_minus_owned_12m_pp` compares rent with owner-occupied housing. Optional `month` (default: the latest published CPI month) and `since` (chain-linked change since an earlier month, with `vs_cpi_since_pp`). Series from January 1983, chain-linked across base changes and the January 1985 division by 100. One API request.
- `cbs://housing/latest` resource: the latest rent and housing services in the CPI.
- `HOUSING_CODE`, `RENT_CODE`, `OWNED_DWELLINGS_SERVICES_CODE`, `OTHER_HOUSING_EXPENSES_CODE`, `DWELLINGS_MAINTENANCE_CODE`, `HOUSING_COMPONENTS`, `HOUSING_RELATED`, `HOUSING_SERVICES_CODES`, `housingRow` and the `HousingServicesResult` / `HousingRow` types exported for library use.
- 11 new tests (142 total) with responses recorded from the live API on 2026-12-28, when the latest CPI was November 2026 (housing +4.1% in 12 months vs CPI +1.4%; since January 2020 housing +27.24% vs CPI +19.3%).

## [0.5.0] - 2026-12-15

### Added

- `get_dwelling_prices` tool (מדד מחירי דירות): one period of the dwelling price index for the country (`40010`), new dwellings (`70000`) and the six districts (Jerusalem, North, Haifa, Center, Tel Aviv, South) — value, change vs the previous period as published and the 12-month change (CBS publishes none for the districts, so theirs is computed from the index values; it matches the press release) — with districts ranked by 12-month change and the `highest_12m` / `lowest_12m`. Optional `period` (default: the latest) and `since` (chain-linked change and annualized rate since an earlier period, with a `missing` list for series that did not exist yet). Handles the bi-monthly calendar: the value labelled M covers transactions in M and M+1 and is published on the 15th of M+3; the three most recent values are flagged `provisional`; `next_publication` gives the next due date. One API request.
- `cbs://dwellings/latest` resource: the latest dwelling price index by district.
- `npm run record-fixtures -- --only <name>` records only the matching scenarios and merges them into the manifest, so adding a tool no longer refreshes every other fixture.
- `DWELLING_DISTRICTS`, `dwellingPeriod`, `dwellingRow`, `latestDwellingPeriod` and the `DwellingPricesResult` type exported for library use.
- 14 new tests (131 total) with responses recorded from the live API on 2026-12-15, including the district figures of the CBS release of 2026-11-15 (12-month change Haifa +0.3%, Tel Aviv −2.1%).

### Fixed

- `published_on` for the dwelling indices (`40010`, `70000`, `60000`–`60500`) said the 15th of the next month, like the CPI; they are published two months later (August 2026 → 2026-11-15). Affects `get_latest_index`, `calculate_linked_schedule` and `calculate_real_change`.
- The new-dwellings series (`70000`) is never requested before November 2018: the API answers HTTP 500 "Price Data" for any request that includes it earlier, which would fail the whole request.

## [0.4.0] - 2026-12-04

### Added

- `calculate_real_change` tool (שינוי ריאלי): did an amount keep up with inflation? Takes 2–120 `{month, amount, label?}` values in any order — a salary over the years, rent paid, the price of a product or a flat — and returns each value in prices of one reference month (`in_prices_of`, default the latest published index), the nominal change, inflation and real change between consecutive values and since the first, compound annual nominal/inflation/real rates for spans of 12 months or more, `kept_up_with_inflation`, the amount that would merely have kept up (`inflation_matching_amount`, the first amount linked) and the `gap`, plus the highest and lowest real values. Uses the actual index of each month (מדד בגין), chain-linked across base changes and the 1985 rescale; works with any monthly index (CPI by default). One API request.
- `realValues`, `MAX_REAL_VALUES` and the `RealChangeResult` / `RealValuesTable` types exported for library use.
- 11 new tests (117 total) with responses recorded from the live API on 2026-12-04, including a cross-check against the compounded published monthly changes (June 1984 → June 1986: +658.76%).

## [0.3.0] - 2026-11-28

### Added

- `calculate_linked_schedule` tool (לוח תשלומים צמוד מדד): a schedule of `payments` payments of `amount` every `interval_months` (1–12) from `start_date`, each linked from one base index — `base_month`, or the index known on `base_date` (e.g. the contract signing date) — to the index known on its payment date, chain-linked across base changes and the 1985 rescale. Every payment lists its index month and value, factor, linked amount and linkage differential; totals are given for the whole schedule, for payments whose index is already published and for future payments, which are marked `estimated` and use the latest published index. `no_decrease` floors each payment at the base amount. One API request for up to 360 payments.
- Month-end-safe payment dates: 31 January + 1 month is 28/29 February and every date is counted from the start, so a schedule never drifts off the 31st.
- `buildSchedule`, `paymentDates`, `addMonthsToDate` and the `LinkedScheduleResult` type exported for library use.
- 12 new tests (106 total) with responses recorded from the live API on 2026-11-28; schedule results match the official CBS calculator (e.g. 250,000 ₪ on the building inputs index, 2026-01-31 → 2026-11-28: 257,905.14 ₪).

## [0.2.0] - 2026-11-23

### Added

- `get_annual_changes` tool: year-by-year change of any index — December-over-December (Q4-over-Q4 for quarterly series), the 12-month rate as published by CBS, the change of the annual average and year-to-date for the current year — with cumulative/average/highest/lowest summary. For the headline CPI each year is checked against the Bank of Israel 1%–3% inflation target (since 2003). Defaults to the CPI over the last 10 years; covers 1951 to today.
- `cbs://cpi/annual` resource: annual CPI inflation for the last 10 years against the target.
- `continuousSeries`, `linkInSeries` and `annualChanges` exported for library use.
- 19 new tests (94 total) with responses recorded from the live API on 2026-11-23.

### Fixed

- Ranges spanning January 1985 were wrong: CBS divided the CPI by 100 then without changing the base label ("Average 1980"), and the coefficient into "Average 1985" is on the old scale. `get_index_history`, `compare_indices` and `calculate_linked_amount` (by months) linked December 1984 → December 1985 as −97% and rebased values were 100× off. Scale breaks are now detected where a step contradicts the published monthly change and repaired by the power of ten (+185.2%, as published); `get_index_history` lists them in `scale_breaks`.

## [0.1.0] - 2026-11-22

### Added

- MCP server for the Israel Central Bureau of Statistics price-index API (`api.cbs.gov.il/index`, public, no key).
- Tools: `list_chapters`, `search_indices` (bilingual English/Hebrew search over ~1,350 indices), `get_latest_index`, `get_index_history` (chain-linked across base changes, rebased series), `compare_indices`, `get_cpi_summary` and `calculate_linked_amount` (הצמדה למדד by index month or by known-index date via the official CBS calculator, with an optional index floor).
- Resources: `cbs://chapters`, `cbs://featured`, `cbs://cpi/latest` and the `cbs://index/{code}` template with code completion.
- stdio transport and stateless Streamable HTTP (`--http`, `--port`, `--host`, `--allowed-origin`, `/healthz`, origin guard, 1 MB body cap).
- In-memory TTL cache (5 minutes for data, 12 hours for the catalog; `--cache-ttl` / `CBS_CACHE_TTL`) with in-flight de-duplication, shared across HTTP requests.
- Retries with backoff for the API's intermittent dropped connections; calculator validation errors are not retried.
- 75 vitest tests replaying responses recorded from the live API (`npm run record-fixtures`), CI on Node 20/22/24 and a Docker smoke test.

[0.6.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Shtibel1/cbs-mcp/releases/tag/v0.1.0
