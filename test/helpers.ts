import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Plain ESM module shared with scripts/record-fixtures.mjs.
import { SCENARIOS, fixtureKey } from "./scenarios.mjs";

const dir = new URL("./fixtures/", import.meta.url);
const manifest: Record<string, { file: string; status: number }> = JSON.parse(
  readFileSync(fileURLToPath(new URL("manifest.json", dir)), "utf8"),
);

export function fixture(file: string): string {
  return readFileSync(fileURLToPath(new URL(file, dir)), "utf8");
}

export function fixtureJson<T = unknown>(file: string): T {
  return JSON.parse(fixture(file)) as T;
}

/** File name of the recorded response for an API path + query (order-insensitive). */
export function recordedFile(pathAndQuery: string): string {
  const entry = manifest[fixtureKey(new URL(pathAndQuery, "https://api.cbs.gov.il"))];
  if (!entry) throw new Error(`No fixture for ${pathAndQuery}`);
  return entry.file;
}

/** Recorded on Sunday 2026-11-22 (Israel). */
export const NOW = () => new Date(SCENARIOS.now as string);

export interface Recorded {
  urls: URL[];
}

/**
 * A fetch that replays responses recorded from the real CBS API (see
 * scripts/record-fixtures.mjs). Unrecorded requests fail loudly so tests never
 * hit the network.
 */
export function fixtureFetch(recorded: Recorded = { urls: [] }): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    recorded.urls.push(url);
    const entry = manifest[fixtureKey(url)];
    if (!entry) return new Response(JSON.stringify({ Message: `unrecorded request ${url}` }), { status: 599 });
    return new Response(fixture(entry.file), { status: entry.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

export const noNetwork = (async () => {
  throw new Error("network must not be used");
}) as unknown as typeof fetch;

/** JSON response helper for synthetic fetch mocks. */
export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
