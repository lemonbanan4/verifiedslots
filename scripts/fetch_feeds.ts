/**
 * Remote feed fetcher.
 *
 * Reads feed URLs from the environment (process.env only; no dotenv):
 *   FEED_URLS           comma-separated list of https CSV/JSON feed URLs
 *   THREESNET_FEED_URL  a single 3SNET feed URL
 *
 * Each response is status-checked, size-capped, time-limited and parse-checked
 * before it is accepted. Accepted payloads are returned as in-memory sources
 * (so a dry run can ingest them) and, when `write` is set, saved as raw
 * snapshots in src/content/feeds/ (gitignored). Feed URLs often embed API
 * keys, so only the hostname is ever logged.
 */
import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";
import { parseFeedFile } from "../src/lib/feed/normalize";

export const FEEDS_DIR = path.resolve("src/content/feeds");
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 20 * 1024 * 1024;
const RETRIES = 1;

export interface RemoteSource { file: string; content: string }
export interface FetchResult { sources: RemoteSource[]; configured: number; errors: string[]; warnings: string[] }

export function configuredUrls(env: Record<string, string | undefined> = process.env): string[] {
  const urls = [
    ...(env.FEED_URLS ?? "").split(","),
    env.THREESNET_FEED_URL ?? "",
  ].map((u) => u.trim()).filter(Boolean);
  return [...new Set(urls)];
}

const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return "invalid-url"; } };

async function download(url: string): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: "follow", headers: { "user-agent": "VerifiedSlotsFeedFetcher/1.0", accept: "text/csv,application/json,*/*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) throw new Error("response too large");
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error("response too large");
    return buf.toString("utf-8");
  } catch (e) {
    throw (e as Error).name === "AbortError" ? new Error(`timeout after ${TIMEOUT_MS / 1000}s`) : e;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchFeeds(opts: { write: boolean; urls?: string[]; feedsDir?: string }): Promise<FetchResult> {
  const urls = opts.urls ?? configuredUrls();
  const feedsDir = opts.feedsDir ?? FEEDS_DIR;
  const result: FetchResult = { sources: [], configured: urls.length, errors: [], warnings: [] };

  for (const url of urls) {
    const host = hostOf(url);
    if (!/^https:\/\//i.test(url)) { result.errors.push(`${host}: feed URL must be https`); continue; }
    // Stable filename per URL so each run overwrites its own snapshot.
    const file = `remote-${host.replace(/[^a-z0-9.-]/gi, "_")}-${createHash("sha256").update(url).digest("hex").slice(0, 8)}`;
    let body = "";
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt <= RETRIES && !body; attempt++) {
      try { body = await download(url); } catch (e) { lastErr = e as Error; }
    }
    if (!body) { result.errors.push(`${host}: ${lastErr?.message ?? "empty response"}`); continue; }

    const ext = /^\s*[[{]/.test(body) ? "json" : "csv";
    try {
      const rows = parseFeedFile(`${file}.${ext}`, body);
      if (rows.length === 0) { result.errors.push(`${host}: feed contains no rows`); continue; }
    } catch (e) {
      result.errors.push(`${host}: unparseable ${ext.toUpperCase()} (${(e as Error).message})`);
      continue;
    }
    result.sources.push({ file: `${file}.${ext}`, content: body });
    if (opts.write) {
      fs.mkdirSync(feedsDir, { recursive: true });
      const target = path.join(feedsDir, `${file}.${ext}`);
      fs.writeFileSync(`${target}.tmp`, body, "utf-8");
      fs.renameSync(`${target}.tmp`, target); // atomic: never leaves a half-written snapshot
    }
  }
  return result;
}

// CLI: `npx tsx scripts/fetch_feeds.ts [--dry-run]`
if (process.argv[1] && /fetch_feeds\.ts$/.test(process.argv[1])) {
  fetchFeeds({ write: !process.argv.includes("--dry-run") }).then((r) => {
    if (r.configured === 0) { console.log("[fetch] no FEED_URLS / THREESNET_FEED_URL configured; nothing to fetch"); return; }
    console.log(`[fetch] ${r.sources.length}/${r.configured} feed(s) fetched`);
    r.errors.forEach((e) => console.error(`  error: ${e}`));
    process.exit(r.errors.length ? 1 : 0);
  });
}
