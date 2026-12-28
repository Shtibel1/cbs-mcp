# Fixtures

Every `*.json` file here is a real response from `https://api.cbs.gov.il/index`, recorded on **2026-11-22** (Asia/Jerusalem; the payment-schedule series on 2026-11-28 the real-change series on 2026-12-04 and the dwelling-price series on 2026-12-15 and the housing-services series on 2026-12-28 (when the latest CPI was November 2026)) by `npm run record-fixtures` (`scripts/record-fixtures.mjs`). `manifest.json` maps each request (path + sorted query string) to its file, and `test/helpers.ts` replays them so the tests never touch the network.

The requests are exactly the ones made by the scenarios in `test/scenarios.mjs`. To refresh: `npm run record-fixtures`, then update the expected numbers in the tests (the CBS publishes a new CPI on the 15th of every month).

Never hand-edit or invent API data here. Synthetic responses (paging, quarterly series, retries, errors) live inline in the tests and are labelled as such.
