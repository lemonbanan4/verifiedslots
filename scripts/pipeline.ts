/**
 * npm run pipeline:sync [-- --dry-run] [--offline]
 *
 * Stages: ingest feeds -> merge with reviews + editorial overrides -> quality
 * gate -> validate JSON-LD / canonicals / sitemap entries -> link checks.
 * --dry-run never writes files. Without it, only src/data/feed-operators.json
 * is written; nothing is committed, pushed or deployed.
 * --offline skips ALL network access: remote feed fetching and link checks.
 * Without --offline, feeds from FEED_URLS / THREESNET_FEED_URL are fetched first
 * (snapshots saved to src/content/feeds/ unless --dry-run).
 */
import { ingest } from "./ingest_feed";
import { fetchFeeds } from "./fetch_feeds";
import { buildComparisonJsonLd, buildComparisons, comparisonUrl, loadOverrides, mergeOperators, BASE_URL } from "../src/lib/feed/operators";
import { casinos } from "../src/data/casinos";
import { getRegulatorMeta } from "../src/data/regulators";

const dryRun = process.argv.includes("--dry-run");
const offline = process.argv.includes("--offline");
const problems: string[] = [];
const warnings: string[] = [];

async function checkUrl(url: string): Promise<string | null> {
  const attempt = async (method: string) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try { return await fetch(url, { method, redirect: "follow", signal: ctl.signal, headers: { "user-agent": "VerifiedSlotsLinkCheck/1.0" } }); }
    finally { clearTimeout(t); }
  };
  try {
    let res = await attempt("HEAD");
    if (res.status === 405 || res.status === 403) res = await attempt("GET");
    return res.status >= 400 ? `HTTP ${res.status}` : null;
  } catch (e) {
    return (e as Error).name === "AbortError" ? "timeout" : "unreachable";
  }
}

async function main() {
  console.log(`[pipeline] mode: ${dryRun ? "DRY RUN (no writes)" : "SYNC (writes feed-operators.json only)"}${offline ? ", offline" : ""}`);

  // 0. Remote feeds (skipped offline or when none are configured)
  let sources: { file: string; content: string }[] = [];
  let fetchFailed = false;
  if (offline) console.log("[0/4] fetch: skipped (--offline)");
  else {
    const fetched = await fetchFeeds({ write: !dryRun });
    sources = fetched.sources;
    fetched.errors.forEach((e) => problems.push(`fetch: ${e}`));
    fetchFailed = fetched.errors.length > 0;
    console.log(
      fetched.configured === 0
        ? "[0/4] fetch: no feed URLs configured; using local feed files only"
        : `[0/4] fetch: ${fetched.sources.length}/${fetched.configured} remote feed(s) fetched`,
    );
  }

  // 1. Ingest. After a failed fetch we must not rewrite feed-operators.json:
  // CI keeps no snapshots, so a partial fetch would silently drop operators.
  const ing = ingest({ write: !dryRun && !fetchFailed, extraSources: sources });
  console.log(`[1/4] ingest: ${ing.files.length} feed file(s), ${ing.rowsRead} row(s) -> ${ing.records.length} normalized record(s)`);
  ing.warnings.forEach((w) => warnings.push(`ingest: ${w}`));
  ing.errors.forEach((e) => problems.push(`ingest: ${e}`));

  // 2. Merge + quality gate (uses in-memory feed records so dry-run == real run)
  const overrides = loadOverrides();
  const operators = mergeOperators(casinos, ing.records, overrides);
  const build = buildComparisons(operators, overrides);
  console.log(`[2/4] merge: ${operators.length} operator(s); ${operators.length - build.rejected.length} pass the quality gate, ${build.rejected.length} rejected`);
  build.rejected.forEach((r) => console.log(`      - rejected ${r.slug}: ${r.reasons.join("; ")}`));
  build.skippedPages.forEach((s) => console.log(`      - no page for /compare/${s.licenseType}: only ${s.count} qualifying operator(s)`));

  // 3. Page validation
  let linkCount = 0;
  const internal = new Set<string>(["/", "/licenses", "/audits"]);
  casinos.forEach((c) => internal.add(`/audits/${c.licenseType.toLowerCase()}/${c.slug.toLowerCase()}`));
  const external = new Map<string, string>();
  for (const cmp of build.comparisons) {
    const label = `/compare/${cmp.licenseType}`;
    const ld = buildComparisonJsonLd(cmp);
    try { JSON.parse(JSON.stringify(ld)); } catch { problems.push(`${label}: JSON-LD not serializable`); }
    const list = ld[0] as any;
    if (list.numberOfItems !== cmp.operators.length) problems.push(`${label}: ItemList count mismatch`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cmp.lastVerified)) problems.push(`${label}: bad last-verified date`);
    if (!comparisonUrl(cmp.licenseType).startsWith(BASE_URL)) problems.push(`${label}: bad canonical`);
    if (!getRegulatorMeta(cmp.licenseType).shortLabel) problems.push(`${label}: missing regulator meta`);
    for (const o of cmp.operators) {
      if (o.hasReviewPage) {
        linkCount++;
        if (!internal.has(`/audits/${o.licenseType}/${o.slug}`)) problems.push(`${label}: internal link to missing review /audits/${o.licenseType}/${o.slug}`);
      }
      if (o.affiliateUrl) external.set(o.affiliateUrl, `${label} (${o.slug})`);
    }
  }
  console.log(`[3/4] pages: ${build.comparisons.length} comparison page(s) validated (JSON-LD, canonical, dates); ${linkCount} internal link(s) OK`);

  // 4. External link check
  if (offline) console.log(`[4/4] external links: skipped (--offline); ${external.size} affiliate URL(s) unchecked`);
  else {
    let bad = 0;
    for (const [url, where] of external) {
      const err = await checkUrl(url);
      if (err) { bad++; warnings.push(`broken affiliate link ${err}: ${url} in ${where}`); }
    }
    console.log(`[4/4] external links: ${external.size} checked, ${bad} failing`);
  }

  warnings.forEach((w) => console.warn(`warn: ${w}`));
  problems.forEach((p) => console.error(`ERROR: ${p}`));
  console.log(problems.length ? `\nFAILED with ${problems.length} error(s)` : `\nOK — ${build.comparisons.length} page(s) would be published. Nothing was committed or deployed.`);
  process.exit(problems.length ? 1 : 0);
}

main();
