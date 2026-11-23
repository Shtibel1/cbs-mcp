# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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

[0.2.0]: https://github.com/Shtibel1/cbs-mcp/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Shtibel1/cbs-mcp/releases/tag/v0.1.0
