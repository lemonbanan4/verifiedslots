import { isLicenseType } from "@/src/data/regulators";
import type { PublishedOperator, QualityResult } from "./types";

export const MAX_AGE_DAYS = 180;
export const MIN_OPERATORS_PER_PAGE = 3;
const MIN_METRICS = 2;

/** Gate deciding whether an operator may appear on any generated page. */
export function assessOperator(op: PublishedOperator, now = new Date()): QualityResult {
  const reasons: string[] = [];
  if (!op.name || op.name.length < 2) reasons.push("missing name");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(op.slug)) reasons.push("invalid slug");
  if (!op.domain || !op.domain.includes(".")) reasons.push("missing domain");
  if (!isLicenseType(op.licenseType)) reasons.push("invalid license type");
  if (!op.licenseNumber) reasons.push("missing license number");
  const verified = Date.parse(op.verifiedAt);
  if (!op.verifiedAt || Number.isNaN(verified)) reasons.push("missing verification date");
  else if ((now.getTime() - verified) / 86_400_000 > MAX_AGE_DAYS) reasons.push(`stale (> ${MAX_AGE_DAYS} days since verification)`);
  const metrics = [op.welcomeBonus, op.wageringX, op.minDeposit, op.payoutHoursMin, op.rating].filter(
    (x) => x !== "" && x !== null && x !== undefined,
  );
  if (metrics.length < MIN_METRICS) reasons.push(`thin: ${metrics.length}/${MIN_METRICS} comparison metrics`);
  return { ok: reasons.length === 0, reasons };
}
