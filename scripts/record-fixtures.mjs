#!/usr/bin/env node
// Re-record the test fixtures from the live CBS API and print a live check of
// every tool. Usage: npm run record-fixtures
// Record only some scenarios (merged into the existing manifest, so other
// fixtures stay as they were): npm run record-fixtures -- --only "dwelling"
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CbsClient } from "../dist/index.js";
import { SCENARIOS, fixtureKey } from "../test/scenarios.mjs";

const dir = new URL("../test/fixtures/", import.meta.url);
mkdirSync(dir, { recursive: true });
const onlyAt = process.argv.indexOf("--only");
const only = onlyAt >= 0 ? process.argv[onlyAt + 1]?.toLowerCase() : undefined;
if (onlyAt >= 0 && !only) throw new Error('--only needs a scenario-name filter, e.g. --only "dwelling"');
const manifestUrl = new URL("manifest.json", dir);
const manifest = only && existsSync(manifestUrl) ? JSON.parse(readFileSync(manifestUrl, "utf8")) : {};

const recordingFetch = async (input, init) => {
  const res = await fetch(input, init);
  const body = await res.text();
  const url = new URL(String(input));
  const key = fixtureKey(url);
  const slug = url.pathname.split("/").filter(Boolean).slice(-2).join("-");
  const file = `${slug}-${createHash("sha1").update(key).digest("hex").slice(0, 10)}.json`;
  writeFileSync(new URL(file, dir), body);
  manifest[key] = { file, status: res.status };
  return new Response(body, { status: res.status, headers: { "Content-Type": "application/json" } });
};

const client = new CbsClient({ fetch: recordingFetch, cacheTtlMs: 60_000, retries: 4, now: () => new Date(SCENARIOS.now) });
let failed = 0;
const cases = only ? SCENARIOS.cases.filter((s) => s.name.toLowerCase().includes(only)) : SCENARIOS.cases;
if (cases.length === 0) throw new Error(`No scenario matches "${only}"`);
for (const s of cases) {
  try {
    const out = await s.run(client);
    console.log(`\n=== ${s.name}\n${JSON.stringify(s.summarize ? s.summarize(out) : out, null, 1).slice(0, 1500)}`);
  } catch (err) {
    console.log(`\n=== ${s.name}\nERROR: ${err.message}`);
    if (!s.expectError) failed++;
  }
}
writeFileSync(manifestUrl, JSON.stringify(manifest, null, 2) + "\n");
console.log(`\nRan ${cases.length} scenarios; the manifest has ${Object.keys(manifest).length} responses; ${failed} unexpected failures.`);
process.exit(failed ? 1 : 0);
