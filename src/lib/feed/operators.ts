import * as fs from "fs";
import * as path from "path";
import { casinos } from "@/src/data/casinos";
import type { Casino } from "@/src/data/casinos";
import { REGULATOR_KEYS, getRegulatorMeta } from "@/src/data/regulators";
import type { LicenseType } from "@/src/data/regulators";
import { parseDurationHours, parseNumber } from "./normalize";
import { MIN_OPERATORS_PER_PAGE, assessOperator } from "./quality";
import type { FeedRecord, OperatorOverride, PublishedOperator } from "./types";

export const BASE_URL = "https://verifiedslots.com";
const FEED_OPERATORS_PATH = path.resolve("src/data/feed-operators.json");
const OVERRIDES_DIR = path.resolve("src/content/overrides");

export function loadFeedRecords(): FeedRecord[] {
  if (!fs.existsSync(FEED_OPERATORS_PATH)) return [];
  return JSON.parse(fs.readFileSync(FEED_OPERATORS_PATH, "utf-8")) as FeedRecord[];
}

/** Editorial overrides live in src/content/overrides/<slug>.json and are never written by ingestion. */
export function loadOverrides(): Record<string, OperatorOverride> {
  const out: Record<string, OperatorOverride> = {};
  if (!fs.existsSync(OVERRIDES_DIR)) return out;
  for (const f of fs.readdirSync(OVERRIDES_DIR).filter((n) => n.endsWith(".json"))) {
    out[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, f), "utf-8"));
  }
  return out;
}

function fromCasino(c: Casino): PublishedOperator {
  const payouts = (c.paymentMethods ?? [])
    .map((p) => parseDurationHours(p.withdrawalTime))
    .filter((h): h is number => h !== null);
  return {
    slug: c.slug.toLowerCase(),
    name: c.name,
    domain: c.domain,
    licenseType: c.licenseType,
    licenseTypes: c.licenseTypes?.length ? c.licenseTypes : [c.licenseType],
    licenseNumber: c.licenseNumber,
    affiliateUrl: c.isPartner ? c.affiliateUrl || "" : "",
    welcomeBonus: c.welcomeBonus || c.bonus || "",
    wageringX: parseNumber(c.wagering),
    minDeposit: parseNumber(c.bonusMinDeposit),
    payoutHoursMin: payouts.length ? Math.min(...payouts) : null,
    rating: typeof c.rating === "number" ? c.rating : null,
    restrictedCountries: c.restrictedCountries ?? [],
    verifiedAt: c.lastModified || c.lastUpdated || "",
    origin: "review",
    hasReviewPage: true,
  };
}

/** Feed values replace commercial fields on a curated review only when present. */
function applyFeed(base: PublishedOperator | undefined, f: FeedRecord): PublishedOperator {
  const { sourceFeed: _s, ...rest } = f;
  if (!base) return { ...rest, licenseTypes: [f.licenseType], origin: "feed", hasReviewPage: false };
  const next: PublishedOperator = { ...base, origin: "review+feed" };
  (["affiliateUrl", "welcomeBonus", "wageringX", "minDeposit", "payoutHoursMin", "rating", "licenseNumber"] as const).forEach((k) => {
    const v = rest[k];
    if (v !== "" && v !== null) (next as any)[k] = v;
  });
  if (f.restrictedCountries.length) next.restrictedCountries = f.restrictedCountries;
  if (f.verifiedAt) next.verifiedAt = f.verifiedAt;
  return next;
}

export function mergeOperators(
  reviews: Casino[],
  feed: FeedRecord[],
  overrides: Record<string, OperatorOverride>,
): PublishedOperator[] {
  const map = new Map<string, PublishedOperator>();
  for (const c of reviews) map.set(c.slug.toLowerCase(), fromCasino(c));
  for (const f of feed) map.set(f.slug, applyFeed(map.get(f.slug), f));
  for (const [slug, ov] of Object.entries(overrides)) {
    const cur = map.get(slug);
    if (!cur) continue;
    const { suppress, ...fields } = ov;
    map.set(slug, { ...cur, ...fields, slug, origin: cur.origin, hasReviewPage: cur.hasReviewPage });
  }
  return [...map.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

export interface Comparison {
  licenseType: LicenseType;
  operators: PublishedOperator[];
  lastVerified: string;
}

export interface ComparisonBuild {
  comparisons: Comparison[];
  rejected: { slug: string; reasons: string[] }[];
  skippedPages: { licenseType: LicenseType; count: number }[];
}

export function buildComparisons(
  operators: PublishedOperator[],
  overrides: Record<string, OperatorOverride> = {},
  now = new Date(),
): ComparisonBuild {
  const rejected: ComparisonBuild["rejected"] = [];
  const ok: PublishedOperator[] = [];
  for (const op of operators) {
    if (overrides[op.slug]?.suppress) { rejected.push({ slug: op.slug, reasons: ["suppressed by editorial override"] }); continue; }
    const q = assessOperator(op, now);
    if (q.ok) ok.push(op); else rejected.push({ slug: op.slug, reasons: q.reasons });
  }
  const comparisons: Comparison[] = [];
  const skippedPages: ComparisonBuild["skippedPages"] = [];
  for (const key of REGULATOR_KEYS) {
    const list = ok
      .filter((o) => o.licenseTypes.includes(key))
      .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || a.slug.localeCompare(b.slug));
    if (list.length < MIN_OPERATORS_PER_PAGE) { skippedPages.push({ licenseType: key, count: list.length }); continue; }
    comparisons.push({ licenseType: key, operators: list, lastVerified: list.map((o) => o.verifiedAt).sort().at(-1)! });
  }
  return { comparisons, rejected, skippedPages };
}

/** Build-time entrypoint used by routes and the sitemap. */
export function getPublishedComparisons(): Comparison[] {
  const overrides = loadOverrides();
  return buildComparisons(mergeOperators(casinos, loadFeedRecords(), overrides), overrides).comparisons;
}

export function comparisonUrl(licenseType: LicenseType): string {
  return `${BASE_URL}/compare/${licenseType}`;
}

/** Page title/heading helpers + JSON-LD (ItemList + BreadcrumbList). */
export function buildComparisonJsonLd(cmp: Comparison) {
  const meta = getRegulatorMeta(cmp.licenseType);
  const url = comparisonUrl(cmp.licenseType);
  return [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `Compare ${meta.shortLabel}-licensed online casinos`,
      url,
      dateModified: cmp.lastVerified,
      numberOfItems: cmp.operators.length,
      itemListElement: cmp.operators.map((o, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: o.name,
        ...(o.hasReviewPage ? { url: `${BASE_URL}/audits/${o.licenseType}/${o.slug}` } : {}),
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: BASE_URL },
        { "@type": "ListItem", position: 2, name: `${meta.shortLabel} comparison`, item: url },
      ],
    },
  ];
}
