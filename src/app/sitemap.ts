import type { MetadataRoute } from "next";
import { casinos } from "@/src/data/casinos";
import { REGULATOR_KEYS } from "@/src/data/regulators";
import auditsData from "@/src/data/audits.json";
import type { Audit } from "@/src/types/audit";
import { getPublishedComparisons } from "@/src/lib/feed/operators";

const BASE_URL = "https://verifiedslots.com";
const audits = auditsData as Audit[];

const STATIC_ROUTES = [
  "",
  "/about-us",
  "/audits",
  "/contact",
  "/cookie-policy",
  "/editorial-policy",
  "/licenses",
  "/partnership",
  "/privacy",
  "/responsible-gambling",
  "/terms",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: `${BASE_URL}${route}`,
    changeFrequency: route === "" ? "daily" : "weekly",
    priority: route === "" ? 1 : 0.7,
  }));

  const licenseEntries: MetadataRoute.Sitemap = REGULATOR_KEYS.map((licenseType) => ({
    url: `${BASE_URL}/licenses/${licenseType}`,
    changeFrequency: "daily",
    priority: 0.9,
  }));

  // One entry per casino at its primary license route only. Casinos with
  // multiple license types also have static pages at those other routes
  // (for contextual per-regulator directory browsing), but those all
  // canonicalize back to this primary URL — submitting them here too would
  // just tell Google to crawl and compare duplicate pages against each other.
  const reviewEntries: MetadataRoute.Sitemap = casinos.map((casino) => ({
    url: `${BASE_URL}/audits/${casino.licenseType.toLowerCase()}/${casino.slug.toLowerCase()}`,
    lastModified: casino.lastModified ? new Date(casino.lastModified) : undefined,
    changeFrequency: "weekly" as const,
    priority: 0.8,
  }));

  const insightEntries: MetadataRoute.Sitemap = audits.map((audit) => ({
    url: `${BASE_URL}/audits/insights/${audit.slug.toLowerCase()}`,
    lastModified: new Date(audit.date),
    changeFrequency: "monthly",
    priority: 0.6,
  }));

  // Generated comparison pages: only licence types that passed the quality
  // gate (see src/lib/feed/quality.ts), with the real last-verified date.
  const comparisonEntries: MetadataRoute.Sitemap = getPublishedComparisons().map((cmp) => ({
    url: `${BASE_URL}/compare/${cmp.licenseType}`,
    lastModified: new Date(cmp.lastVerified),
    changeFrequency: "weekly" as const,
    priority: 0.85,
  }));

  return [...staticEntries, ...licenseEntries, ...comparisonEntries, ...reviewEntries, ...insightEntries];
}
