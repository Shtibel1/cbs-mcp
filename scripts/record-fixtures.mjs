#!/usr/bin/env node
// Re-record the test fixtures from the live CBS API and print a live check of
// every tool. Usage: npm run record-fixtures
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { CbsClient } from "../dist/index.js";
import { SCENARIOS, fixtureKey } from "../test/scenarios.mjs";

const dir = new URL("../test/fixtures/", import.meta.url);
mkdirSync(dir, { recursive: true });
const manifest = {};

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
for (const s of SCENARIOS.cases) {
  try {
    const out = await s.run(client);
    console.log(`\n=== ${s.name}\n${JSON.stringify(s.summarize ? s.summarize(out) : out, null, 1).slice(0, 1500)}`);
  } catch (err) {
    console.log(`\n=== ${s.name}\nERROR: ${err.message}`);
    if (!s.expectError) failed++;
  }
}
writeFileSync(new URL("manifest.json", dir), JSON.stringify(manifest, null, 2) + "\n");
console.log(`\nRecorded ${Object.keys(manifest).length} responses; ${failed} unexpected failures.`);
process.exit(failed ? 1 : 0);
