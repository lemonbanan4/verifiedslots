import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import { createLogger } from "@/src/utils/logging";

const log = createLogger("build-data");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function gitCommitDate(filePath: string): string | null {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", filePath], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return ISO_DATE.test(out) ? out : null;
  } catch {
    return null;
  }
}

function resolveVerifiedDate(casino: Record<string, any>, filePath: string): string {
  for (const key of ["lastVerified", "updatedAt"]) {
    const v = casino[key];
    if (typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v))) return v;
    if (v !== undefined) log.warn(`${path.basename(filePath)}: ignoring invalid ${key} "${v}" (expected YYYY-MM-DD)`);
  }
  const fromGit = gitCommitDate(filePath);
  if (fromGit) return fromGit;
  // Untracked file or no git history (e.g. a shallow CI clone could report a
  // misleading date, so CI must use fetch-depth: 0). Never fall back to mtime.
  const published = typeof casino.datePublished === "string" && ISO_DATE.test(casino.datePublished) ? casino.datePublished : "";
  log.warn(`${path.basename(filePath)}: no lastVerified and no git history; using datePublished "${published}"`);
  return published;
}

function main() {
  const reviewsDir = path.resolve("./src/content/reviews");
  const outputPath = path.resolve("./src/data/casinos.ts");

  if (!fs.existsSync(reviewsDir)) {
    log.error(`Content directory not found at: ${reviewsDir}`);
    process.exit(1);
  }

  const files = fs.readdirSync(reviewsDir).filter((file) => file.endsWith(".json"));
  const casinos: any[] = [];

  for (const file of files) {
    const filePath = path.join(reviewsDir, file);
    try {
      const content = fs.readFileSync(filePath, "utf-8");
      const casino = JSON.parse(content);
      
      // Fact-check stamp: explicit lastVerified/updatedAt in the review JSON,
      // else the file's last git commit date. (File mtime is NOT used: it is
      // reset on every fresh clone, which made every review look just-verified.)
      const formattedDate = resolveVerifiedDate(casino, filePath);
      casino.lastModified = formattedDate;
      casino.lastUpdated = formattedDate;

      // Fallback values for required fields if they are missing in the scraped JSON
      casino.bonus = casino.bonus || casino.bonusMatchOffer || "";
      casino.wagering = casino.wagering || casino.bonusWagering || "";
      casino.welcomeBonus = casino.welcomeBonus || casino.bonusMatchOffer || "";

      casinos.push(casino);
    } catch (err) {
      log.error(`Error parsing JSON file: ${filePath}`, { error: err });
      process.exit(1);
    }
  }

  // Sort casinos by name or rating to keep the list stable
  casinos.sort((a, b) => a.name.localeCompare(b.name));
  const interfacesCode = `import type { LicenseType } from "@/src/data/regulators";

export interface ResponsibleGamblingTool {
  title: string;
  description: string;
  status: "success" | "warning" | "error" | "supported";
  iconName: "euro" | "clock" | "ban" | "shield-ban" | "alert";
}
export interface FAQItem {
  question: string;
  answer: string;
}

export interface ComparisonRow {
  feature: string;
  thisCasino: string;
  regulatedStandard: string;
  status: "success" | "warning" | "danger" | "neutral";
}

export interface PaymentMethodItem {
  name: string;
  type: string;
  depositTime: string;
  withdrawalTime: string;
  fees: string;
}

export interface GameCategory {
  title: string;
  description: string;
  notable: string;
  iconName: "slots" | "dice" | "live";
}

export interface Casino {
  id: string;
  name: string;
  slug: string;
  domain: string;
  isKsaLicensed: boolean;
  isLicensedInNL: boolean;
  license: string;
  licenseType: LicenseType;
  licenseTypes?: LicenseType[];
  restrictedCountries: string[];
  bonus: string;
  wagering: string;
  licenseNumber: string;
  rating: number;
  author: string;
  datePublished: string;
  lastModified: string;
  lastUpdated: string;
  logoColor: string; // Tailwind class, e.g. "from-emerald-500 to-blue-600"
  
  // Hero section
  welcomeBonus: string;
  gameLibraryCount: string;
  summaryText: string;
  warningText?: string;
  affiliateUrl: string;
  affiliateGeos?: string[];
  isPartner?: boolean;
  complianceScore?: number;
  auditReference?: string;

  // Verdict section
  editorialVerdict?: string;
  pros: string[];
  cons: string[];

  // Security & License section
  securityTitle: string;
  securitySummary: string;
  securityWarning: string;
  securityPoints: Array<{
    title: string;
    description: string;
    iconName: "shield" | "zap" | "alert" | "shield-ban";
    status: "success" | "warning" | "danger";
  }>;

  // Bonus section
  bonusMatchOffer: string;
  bonusWagering: string;
  bonusMinDeposit: string;
  bonusValidity: string;
  bonusMaxBet: string;
  bonusTermsVerdict: string;
  bonusTermsDetails: Array<{
    title: string;
    description: string;
  }>;

  // Game Variety section
  gameSummary: string;
  gameCategories: GameCategory[];
  gameContributions?: Array<{
    category: string;
    contribution: string;
  }>;

  // Payment Methods section
  paymentSummary: string;
  paymentMethods: PaymentMethodItem[];

  // Responsible Gambling section
  rgTitle?: string;
  rgSummary?: string;
  rgTools?: ResponsibleGamblingTool[];

  // Comparison section
  comparisonTitle: string;
  comparisonRows: ComparisonRow[];

  // FAQ section
  faqs: FAQItem[];
  localizedBonuses?: {
    [key: string]: {
      offer: string;
      wagering: string;
    };
  };
}
`;

  const casinosCode = `${interfacesCode}\nexport const casinos: Casino[] = ${JSON.stringify(casinos, null, 2)};\n\nexport function isCasinoAvailableInCountry(slug: string, countryCode: string): boolean {\n  const casino = casinos.find((c) => c.slug === slug);\n  if (!casino) return false;\n  return !casino.restrictedCountries.includes(countryCode);\n}\n\n// Multi-licensed operators (e.g. bet365 holds ksa+mga+ukgc) only expose one\n// value via \`licenseType\` (the primary license) — checking that field alone\n// undercounts/excludes operators for any license they hold secondarily.\n// This checks the full \`licenseTypes\` array, falling back to \`licenseType\`\n// for operators that only ever held a single license.\nexport function casinoHoldsLicense(casino: Casino, licenseType: string): boolean {\n  const types = casino.licenseTypes && casino.licenseTypes.length > 0 ? casino.licenseTypes : [casino.licenseType];\n  return types.includes(licenseType as Casino["licenseType"]);\n}\n\n// Whether the affiliate CTA may be shown to a visitor in \`countryCode\`.\n// An offer with no \`affiliateGeos\` is unrestricted; a restricted one requires\n// a positively known, matching country — an empty/unknown code keeps the CTA\n// hidden rather than sending the visitor to the network's \"disabled\" page.\nexport function isAffiliateOfferAvailable(\n  casino: Pick<Casino, "affiliateUrl" | "affiliateGeos" | "isPartner">,\n  countryCode: string,\n): boolean {\n  if (!casino.isPartner) return false;\n  if (!casino.affiliateUrl || casino.affiliateUrl.trim().length === 0) return false;\n  if (!casino.affiliateGeos || casino.affiliateGeos.length === 0) return true;\n  return casino.affiliateGeos.includes(countryCode.toUpperCase());\n}\n\n// Whether a casino has a real affiliate deal at all, regardless of whether\n// the visitor's own geo happens to qualify for it right now — used to rank\n// partner brands to the top of directory listings so they get seen first,\n// independent of the (geo-aware) CTA-visibility check above.\nexport function hasAffiliateDeal(casino: Pick<Casino, "affiliateUrl" | "isPartner">): boolean {\n  return !!casino.isPartner && !!casino.affiliateUrl && casino.affiliateUrl.trim().length > 0;\n}\n\n// Stable sort that floats casinos with a real affiliate deal to the top,\n// preserving the existing relative order within each group.\nexport function sortByAffiliatePriority<T extends Pick<Casino, "affiliateUrl" | "isPartner">>(\n  list: T[],\n): T[] {\n  return [...list].sort((a, b) => Number(hasAffiliateDeal(b)) - Number(hasAffiliateDeal(a)));\n}\n`;

  fs.writeFileSync(outputPath, casinosCode, "utf-8");
  log.info(`Successfully compiled ${casinos.length} reviews from JSON to ${outputPath}`);
}

main();
