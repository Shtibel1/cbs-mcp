# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-11-22

### Added

- MCP server for the Israel Central Bureau of Statistics price-index API (`api.cbs.gov.il/index`, public, no key).
- Tools: `list_chapters`, `search_indices` (bilingual English/Hebrew search over ~1,350 indices), `get_latest_index`, `get_index_history` (chain-linked across base changes, rebased series), `compare_indices`, `get_cpi_summary` and `calculate_linked_amount` (הצמדה למדד by index month or by known-index date via the official CBS calculator, with an optional index floor).
- Resources: `cbs://chapters`, `cbs://featured`, `cbs://cpi/latest` and the `cbs://index/{code}` template with code completion.
- stdio transport and stateless Streamable HTTP (`--http`, `--port`, `--host`, `--allowed-origin`, `/healthz`, origin guard, 1 MB body cap).
- In-memory TTL cache (5 minutes for data, 12 hours for the catalog; `--cache-ttl` / `CBS_CACHE_TTL`) with in-flight de-duplication, shared across HTTP requests.
- Retries with backoff for the API's intermittent dropped connections; calculator validation errors are not retried.
- 75 vitest tests replaying responses recorded from the live API (`npm run record-fixtures`), CI on Node 20/22/24 and a Docker smoke test.

[0.1.0]: https://github.com/Shtibel1/cbs-mcp/releases/tag/v0.1.0
