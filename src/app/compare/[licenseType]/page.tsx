import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getRegulatorMeta, isLicenseType } from "@/src/data/regulators";
import { buildComparisonJsonLd, comparisonUrl, getPublishedComparisons } from "@/src/lib/feed/operators";

// Only licence types with enough qualifying operators are generated; anything
// else 404s so thin pages are never published.
export const dynamicParams = false;

interface PageProps {
  params: Promise<{ licenseType: string }>;
}

export async function generateStaticParams() {
  return getPublishedComparisons().map((c) => ({ licenseType: c.licenseType }));
}

function find(licenseType: string) {
  if (!isLicenseType(licenseType)) return undefined;
  return getPublishedComparisons().find((c) => c.licenseType === licenseType);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { licenseType } = await params;
  const cmp = find(licenseType);
  if (!cmp) return {};
  const meta = getRegulatorMeta(cmp.licenseType);
  const title = `Compare ${meta.shortLabel}-licensed casinos (${cmp.operators.length} verified) | VerifiedSlots`;
  const description = `Side-by-side comparison of ${cmp.operators.length} ${meta.shortLabel}-licensed operators: bonus, wagering, minimum deposit and payout speed. Last verified ${cmp.lastVerified}.`;
  return {
    title,
    description,
    alternates: { canonical: comparisonUrl(cmp.licenseType) },
    openGraph: { title, description, url: comparisonUrl(cmp.licenseType), type: "website" },
  };
}

const fmtPayout = (h: number | null) => (h === null ? "—" : h === 0 ? "Instant" : h < 24 ? `${h}h` : `${Math.round(h / 24)}d`);

export default async function ComparePage({ params }: PageProps) {
  const { licenseType } = await params;
  const cmp = find(licenseType);
  if (!cmp) notFound();
  const meta = getRegulatorMeta(cmp.licenseType);

  return (
    <main className="mx-auto max-w-6xl px-4 py-12">
      {buildComparisonJsonLd(cmp).map((ld, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      ))}
      <h1 className="text-3xl font-bold">Compare {meta.shortLabel}-licensed casinos</h1>
      <p className="mt-2 text-slate-400">
        {cmp.operators.length} operators with a verified {meta.shortLabel} licence. Data last verified{" "}
        <time dateTime={cmp.lastVerified}>{cmp.lastVerified}</time>. Links marked “sponsored” are affiliate links.
      </p>
      <div className="mt-8 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-700 text-slate-400">
              <th className="p-3">Operator</th>
              <th className="p-3">Welcome bonus</th>
              <th className="p-3">Wagering</th>
              <th className="p-3">Min. deposit</th>
              <th className="p-3">Fastest payout</th>
              <th className="p-3">Licence no.</th>
              <th className="p-3">Verified</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {cmp.operators.map((o) => (
              <tr key={o.slug} className="border-b border-slate-800">
                <td className="p-3 font-semibold">
                  {o.hasReviewPage ? <Link href={`/audits/${o.licenseType}/${o.slug}`}>{o.name}</Link> : o.name}
                </td>
                <td className="p-3">{o.welcomeBonus || "—"}</td>
                <td className="p-3">{o.wageringX !== null ? `${o.wageringX}x` : "—"}</td>
                <td className="p-3">{o.minDeposit !== null ? o.minDeposit : "—"}</td>
                <td className="p-3">{fmtPayout(o.payoutHoursMin)}</td>
                <td className="p-3">{o.licenseNumber}</td>
                <td className="p-3"><time dateTime={o.verifiedAt}>{o.verifiedAt}</time></td>
                <td className="p-3">
                  {o.affiliateUrl && o.restrictedCountries.length === 0 && (
                    <a href={o.affiliateUrl} rel="nofollow sponsored noopener noreferrer" target="_blank">Visit site</a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-6 text-xs text-slate-500">
        18+ only. Gamble responsibly. Figures come from operator feeds and our own checks and can change; confirm terms on the operator site.
      </p>
    </main>
  );
}
