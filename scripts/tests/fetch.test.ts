import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { configuredUrls, fetchFeeds } from "../fetch_feeds";
import { ingest } from "../ingest_feed";

test("configuredUrls merges FEED_URLS and THREESNET_FEED_URL, trimmed and deduped", () => {
  const urls = configuredUrls({ FEED_URLS: " https://a.example/x.csv, https://b.example/y.json ,", THREESNET_FEED_URL: "https://a.example/x.csv" });
  assert.deepEqual(urls, ["https://a.example/x.csv", "https://b.example/y.json"]);
  assert.deepEqual(configuredUrls({}), []);
});

test("fetchFeeds with nothing configured is a clean no-op", async () => {
  const r = await fetchFeeds({ write: false, urls: [] });
  assert.deepEqual([r.configured, r.sources.length, r.errors.length], [0, 0, 0]);
});

test("fetchFeeds rejects non-https URLs and never echoes the query string", async () => {
  const r = await fetchFeeds({ write: false, urls: ["http://feeds.example/f.csv?key=SECRET"] });
  assert.equal(r.sources.length, 0);
  assert.equal(r.errors.length, 1);
  assert.ok(!r.errors[0].includes("SECRET"));
});

test("ingest accepts in-memory sources without touching disk (dry run)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-"));
  const out = path.join(dir, "out.json");
  const today = new Date().toISOString().slice(0, 10);
  const res = ingest({
    write: false, feedsDir: dir, outputPath: out,
    extraSources: [{ file: "remote.csv", content: `name,license_type,updated_at\nBeta,KSA,${today}\n` }],
  });
  assert.equal(res.records.length, 1);
  assert.ok(!fs.existsSync(out));
});
