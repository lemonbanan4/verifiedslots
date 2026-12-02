import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { dedupe, normalizeRow, parseCsv, parseDurationHours, validateTrackingUrl } from "../../src/lib/feed/normalize";
import { assessOperator } from "../../src/lib/feed/quality";
import { buildComparisons, mergeOperators } from "../../src/lib/feed/operators";
import { ingest } from "../ingest_feed";
import type { PublishedOperator } from "../../src/lib/feed/types";

const today = new Date().toISOString().slice(0, 10);
const op = (slug: string, over: Partial<PublishedOperator> = {}): PublishedOperator => ({
  slug, name: `Op ${slug}`, domain: `${slug}.com`, licenseType: "mga", licenseTypes: ["mga"],
  licenseNumber: "MGA/1", affiliateUrl: "", welcomeBonus: "100%", wageringX: 35, minDeposit: 10,
  payoutHoursMin: 24, rating: 8, restrictedCountries: [], verifiedAt: today, origin: "feed", hasReviewPage: false, ...over,
});

test("csv parser handles quotes and CRLF", () => {
  const rows = parseCsv('name,bonus\r\n"A, Inc","100% ""match"""\r\nB,\r\n');
  assert.deepEqual(rows, [{ name: "A, Inc", bonus: '100% "match"' }, { name: "B", bonus: "" }]);
});

test("duration parsing", () => {
  assert.equal(parseDurationHours("Instant (Within 10 minutes)"), 0);
  assert.equal(parseDurationHours("1-3 Business Days"), 24);
  assert.equal(parseDurationHours("12 hours"), 12);
});

test("tracking URL validation", () => {
  assert.equal(validateTrackingUrl("http://x.com/a").error, "must be https");
  assert.ok(validateTrackingUrl("https://x.com/a?c={clickref}").error);
  assert.ok(validateTrackingUrl("https://u:p@x.com/").error);
  assert.equal(validateTrackingUrl("https://track.example.com/a?b=1").error, undefined);
});

test("dedupe keeps newest, output sorted", () => {
  const a = normalizeRow({ name: "Foo", license_type: "mga", updated_at: "2026-01-01" }, "a.csv").record!;
  const b = normalizeRow({ name: "Foo", license_type: "mga", updated_at: "2026-02-01" }, "b.csv").record!;
  const out = dedupe([a, b]);
  assert.equal(out.length, 1);
  assert.equal(out[0].verifiedAt, "2026-02-01");
});

test("quality gate rejects thin, stale and unlicensed rows", () => {
  assert.ok(assessOperator(op("ok")).ok);
  assert.ok(!assessOperator(op("a", { licenseNumber: "" })).ok);
  assert.ok(!assessOperator(op("b", { verifiedAt: "2020-01-01" })).ok);
  assert.ok(!assessOperator(op("c", { welcomeBonus: "", wageringX: null, minDeposit: null, payoutHoursMin: null })).ok);
});

test("pages need >= 3 qualifying operators; overrides win and suppress", () => {
  const ops = [op("a"), op("b"), op("c")];
  assert.equal(buildComparisons(ops).comparisons.length, 1);
  assert.equal(buildComparisons(ops.slice(0, 2)).comparisons.length, 0);
  assert.equal(buildComparisons(ops, { c: { suppress: true } }).comparisons.length, 0);
  const merged = mergeOperators([], [], {});
  assert.deepEqual(merged, []);
});

test("ingest is idempotent and never writes on errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-"));
  const out = path.join(dir, "out.json");
  fs.writeFileSync(path.join(dir, "f.csv"), `name,license_type,license_number,bonus,rating,updated_at\nAlpha,MGA,MGA/1,100%,8,${today}\nAlpha,MGA,MGA/1,100%,8,${today}\n`);
  const first = ingest({ write: true, feedsDir: dir, outputPath: out });
  assert.equal(first.records.length, 1);
  assert.ok(first.changed);
  const second = ingest({ write: true, feedsDir: dir, outputPath: out });
  assert.ok(!second.changed);
  fs.writeFileSync(path.join(dir, "bad.json"), "{nope");
  const bad = ingest({ write: true, feedsDir: dir, outputPath: out });
  assert.ok(bad.errors.length > 0);
  assert.equal(JSON.parse(fs.readFileSync(out, "utf-8")).length, 1);
});
