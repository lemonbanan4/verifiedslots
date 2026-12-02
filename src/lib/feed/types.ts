import type { LicenseType } from "@/src/data/regulators";

/** A normalized row from an operator/merchant feed (machine-owned). */
export interface FeedRecord {
  slug: string;
  name: string;
  domain: string;
  licenseType: LicenseType;
  licenseNumber: string;
  affiliateUrl: string; // "" when the feed has none or it failed validation
  welcomeBonus: string;
  wageringX: number | null; // wagering multiple, e.g. 35
  minDeposit: number | null; // in the operator's currency units
  payoutHoursMin: number | null; // fastest withdrawal, hours (0 = instant)
  rating: number | null; // 0-10
  restrictedCountries: string[];
  verifiedAt: string; // ISO date (YYYY-MM-DD) from the feed's own timestamp
  sourceFeed: string;
}

/** Final merged operator used by generated comparison pages. */
export interface PublishedOperator extends Omit<FeedRecord, "sourceFeed"> {
  licenseTypes: LicenseType[];
  /** Where the record came from: curated review, feed, or both. */
  origin: "review" | "feed" | "review+feed";
  /** True when a review page exists at /audits/{licenseType}/{slug}. */
  hasReviewPage: boolean;
}

/** Fields an editor can override in src/content/overrides/<slug>.json. */
export type OperatorOverride = Partial<Omit<PublishedOperator, "slug" | "origin" | "hasReviewPage">> & {
  /** Hard-suppress an operator from all generated pages. */
  suppress?: boolean;
};

export interface QualityResult {
  ok: boolean;
  reasons: string[];
}
