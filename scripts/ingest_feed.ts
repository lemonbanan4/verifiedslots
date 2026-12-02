/**
 * Idempotent feed ingestion.
 *   Reads  src/content/feeds/*.{csv,json}
 *   Writes src/data/feed-operators.json   (machine-owned, deterministic output)
 * Never touches src/content/overrides/ (editorial, human-owned) or reviews.
 */
import * as fs from "fs";
import * as path from "path";
import { dedupe, normalizeRow, parseFeedFile } from "../src/lib/feed/normalize";
import type { FeedRecord } from "../src/lib/feed/types";

export const FEEDS_DIR = path.resolve("src/content/feeds");
export const OUTPUT_PATH = path.resolve("src/data/feed-operators.json");

export interface IngestResult {
  records: FeedRecord[];
  files: string[];
  rowsRead: number;
  warnings: string[];
  errors: string[];
  changed: boolean;
}

export interface ExtraSource { file: string; content: string }

/** `extraSources` are in-memory feeds (e.g. freshly fetched); they replace an on-disk file of the same name. */
export function ingest(opts: { write: boolean; feedsDir?: string; outputPath?: string; extraSources?: ExtraSource[] }): IngestResult {
  const feedsDir = opts.feedsDir ?? FEEDS_DIR;
  const outputPath = opts.outputPath ?? OUTPUT_PATH;
  const warnings: string[] = [];
  const errors: string[] = [];
  const all: FeedRecord[] = [];
  let rowsRead = 0;
  const extra = new Map((opts.extraSources ?? []).map((x) => [x.file, x.content]));
  const onDisk = fs.existsSync(feedsDir) ? fs.readdirSync(feedsDir).filter((f) => /\.(csv|json)$/i.test(f)) : [];
  const files = [...new Set([...onDisk, ...extra.keys()])].sort();

  for (const file of files) {
    let rows: Record<string, unknown>[];
    try {
      rows = parseFeedFile(file, extra.get(file) ?? fs.readFileSync(path.join(feedsDir, file), "utf-8"));
    } catch (e) {
      errors.push(`${file}: ${(e as Error).message}`);
      continue;
    }
    rows.forEach((raw, i) => {
      rowsRead++;
      const { record, issues } = normalizeRow(raw, file);
      issues.forEach((m) => (record ? warnings : errors).push(`${file} row ${i + 1}: ${m}`));
      if (record) all.push(record);
    });
  }

  const records = dedupe(all);
  if (all.length !== records.length) warnings.push(`deduplicated ${all.length - records.length} duplicate row(s)`);

  const next = JSON.stringify(records, null, 2) + "\n";
  const prev = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, "utf-8") : "";
  const changed = next !== prev;
  // Only rewrite when content changed, and never wipe good data because the
  // feeds directory is empty or unreadable.
  const safeToWrite = errors.length === 0 && (files.length > 0 || !prev);
  if (opts.write && changed && safeToWrite) fs.writeFileSync(outputPath, next, "utf-8");
  if (opts.write && changed && !safeToWrite) warnings.push("feed-operators.json NOT updated (errors or no feed files)");
  return { records, files, rowsRead, warnings, errors, changed };
}

// CLI: `npx tsx scripts/ingest_feed.ts [--dry-run]`
if (process.argv[1] && /ingest_feed\.ts$/.test(process.argv[1])) {
  const res = ingest({ write: !process.argv.includes("--dry-run") });
  console.log(`[ingest] ${res.files.length} feed file(s), ${res.rowsRead} row(s) -> ${res.records.length} record(s)${res.changed ? " (changed)" : " (no change)"}`);
  res.warnings.forEach((w) => console.warn(`  warn: ${w}`));
  res.errors.forEach((e) => console.error(`  error: ${e}`));
  process.exit(res.errors.length ? 1 : 0);
}
