import { REGULATOR_KEYS, isLicenseType } from "@/src/data/regulators";
import type { FeedRecord } from "./types";

/* ---------- parsing ---------- */

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function parseFeedFile(filename: string, content: string): Record<string, unknown>[] {
  if (filename.toLowerCase().endsWith(".csv")) return parseCsv(content);
  const data = JSON.parse(content);
  const list = Array.isArray(data) ? data : Array.isArray(data?.operators) ? data.operators : null;
  if (!list) throw new Error(`${filename}: expected a JSON array or {"operators": [...]}`);
  return list;
}

/* ---------- field normalizers ---------- */

const ALIASES: Record<string, string[]> = {
  slug: ["slug", "id", "merchant_id"],
  name: ["name", "merchant_name", "operator", "brand"],
  domain: ["domain", "website", "site"],
  licenseType: ["licenseType", "license_type", "regulator", "license"],
  licenseNumber: ["licenseNumber", "license_number", "licence_number"],
  affiliateUrl: ["affiliateUrl", "affiliate_url", "tracking_url", "deeplink", "aw_deep_link"],
  welcomeBonus: ["welcomeBonus", "welcome_bonus", "bonus", "offer"],
  wagering: ["wagering", "wagering_x", "wageringX"],
  minDeposit: ["minDeposit", "min_deposit"],
  payout: ["payoutHoursMin", "payout_hours", "payout_speed", "withdrawal_time"],
  rating: ["rating", "score"],
  restrictedCountries: ["restrictedCountries", "restricted_countries"],
  verifiedAt: ["verifiedAt", "last_updated", "updated_at", "lastUpdated"],
};

function pick(raw: Record<string, unknown>, field: string): unknown {
  for (const key of ALIASES[field]) {
    const v = raw[key];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return undefined;
}
const str = (v: unknown) => (v === undefined ? "" : String(v).replace(/\s+/g, " ").trim());

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-");
}

export function normalizeDomain(v: string): string {
  return v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

export function parseNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = String(v ?? "").replace(",", ".").match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** "Instant" -> 0, "24 hours" -> 24, "1-3 Business Days" -> 24 (fastest bound). */
export function parseDurationHours(v: unknown): number | null {
  if (typeof v === "number") return v >= 0 ? v : null;
  const s = String(v ?? "").toLowerCase();
  if (!s.trim()) return null;
  if (/instant|immediate/.test(s)) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (/day/.test(s)) return n * 24;
  if (/min/.test(s)) return Math.round((n / 60) * 100) / 100;
  if (/hour|hr|\bh\b/.test(s)) return n;
  return null;
}

const LICENSE_ALIASES: Record<string, string> = {
  ksa: "ksa", kansspelautoriteit: "ksa", mga: "mga", malta: "mga",
  ukgc: "ukgc", uk: "ukgc", dk: "dk", spillemyndigheden: "dk", denmark: "dk",
};

/**
 * Validate an affiliate/tracking URL. Returns the cleaned URL, or "" plus an
 * error. Requires https, a public hostname, no userinfo, and no unexpanded
 * template tokens.
 */
export function validateTrackingUrl(raw: string): { url: string; error?: string } {
  if (!raw) return { url: "" };
  if (/[{}<>]|%7B|%7D/i.test(raw)) return { url: "", error: "unexpanded template token" };
  let u: URL;
  try { u = new URL(raw); } catch { return { url: "", error: "unparseable URL" }; }
  if (u.protocol !== "https:") return { url: "", error: "must be https" };
  if (u.username || u.password) return { url: "", error: "embedded userinfo" };
  if (!u.hostname.includes(".") || /^(localhost|127\.|10\.|192\.168\.)/.test(u.hostname)) return { url: "", error: "non-public host" };
  return { url: u.toString() };
}

function toIsoDate(v: unknown): string {
  const s = str(v);
  if (!s) return "";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/* ---------- normalize + dedupe ---------- */

export function normalizeRow(raw: Record<string, unknown>, sourceFeed: string): { record?: FeedRecord; issues: string[] } {
  const issues: string[] = [];
  const name = str(pick(raw, "name"));
  const domain = normalizeDomain(str(pick(raw, "domain")));
  const slug = slugify(str(pick(raw, "slug")) || name);
  const lic = LICENSE_ALIASES[str(pick(raw, "licenseType")).toLowerCase()];
  if (!name) issues.push("missing name");
  if (!slug) issues.push("missing slug");
  if (!lic || !isLicenseType(lic)) issues.push(`unknown license type (expected one of ${REGULATOR_KEYS.join(", ")})`);
  const tracking = validateTrackingUrl(str(pick(raw, "affiliateUrl")));
  if (tracking.error) issues.push(`affiliate URL dropped: ${tracking.error}`);
  const rating = parseNumber(pick(raw, "rating"));
  const restricted = pick(raw, "restrictedCountries");
  const countries = (Array.isArray(restricted) ? restricted : str(restricted).split(/[;,|]/))
    .map((c) => String(c).trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));
  if (!name || !slug || !lic || !isLicenseType(lic)) return { issues };
  return {
    issues,
    record: {
      slug, name, domain,
      licenseType: lic,
      licenseNumber: str(pick(raw, "licenseNumber")),
      affiliateUrl: tracking.url,
      welcomeBonus: str(pick(raw, "welcomeBonus")),
      wageringX: parseNumber(pick(raw, "wagering")),
      minDeposit: parseNumber(pick(raw, "minDeposit")),
      payoutHoursMin: parseDurationHours(pick(raw, "payout")),
      rating: rating !== null && rating >= 0 && rating <= 10 ? rating : null,
      restrictedCountries: [...new Set(countries)].sort(),
      verifiedAt: toIsoDate(pick(raw, "verifiedAt")),
      sourceFeed,
    },
  };
}

const completeness = (r: FeedRecord) =>
  [r.domain, r.licenseNumber, r.affiliateUrl, r.welcomeBonus, r.wageringX, r.minDeposit, r.payoutHoursMin, r.rating]
    .filter((x) => x !== "" && x !== null).length;

/** Dedupe by slug: newest verifiedAt wins, then most complete, then feed name. */
export function dedupe(records: FeedRecord[]): FeedRecord[] {
  const best = new Map<string, FeedRecord>();
  for (const r of records) {
    const cur = best.get(r.slug);
    if (!cur) { best.set(r.slug, r); continue; }
    const win =
      r.verifiedAt !== cur.verifiedAt ? r.verifiedAt > cur.verifiedAt
      : completeness(r) !== completeness(cur) ? completeness(r) > completeness(cur)
      : r.sourceFeed < cur.sourceFeed;
    if (win) best.set(r.slug, r);
  }
  return [...best.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}
