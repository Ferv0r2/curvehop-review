// Reviewed CSV-era snapshots only; never loads the live research ledger.
import reviewed from "../data/pension-roster-review.json";
import snapshots from "../data/pension-identities.json";

export type PensionIdentity = { companyId: string; name: string; prefix: string; address: string; identityEvidence: string; strictAddress?: true; addressRule?: "published-road-v1" };
export type PensionRosterReview = {
  companyId: string; status: "verified" | "blocked"; legalName: string | null; businessNumber: string | null;
  address: string | null; sourceUrl: string | null; title: string; excerpt: string; checkedOn: string;
  candidateName: string | null; candidatePrefix: string | null; candidateAddress: string | null;
  notes: string; identityEvidence?: string; identityMapping?: string;
};
export const pensionRosterReview = reviewed as PensionRosterReview[];
// Append versions; never edit or delete a snapshot used by an archived receipt.
// Current review decisions only choose active versions. Replay retains every version.
export const LEGACY_PENSION_IDENTITIES: Readonly<Record<string, PensionIdentity>> = { ...snapshots };
export const ACTIVE_LEGACY_PENSION_IDENTITIES: Record<string, PensionIdentity> = {};
for (const review of pensionRosterReview) {
  if (review.status !== "verified") continue;
  const key = review.identityMapping, identity = key && LEGACY_PENSION_IDENTITIES[key];
  if (!key || !identity || identity.companyId !== review.companyId || identity.name !== review.candidateName ||
      identity.prefix !== review.candidatePrefix || identity.address !== review.candidateAddress ||
      identity.identityEvidence !== review.identityEvidence || !review.businessNumber ||
      review.businessNumber.replace(/-/g, "").slice(0, 6) !== identity.prefix || ACTIVE_LEGACY_PENSION_IDENTITIES[key])
    throw new Error("PENSION_MAPPING_INVALID");
  ACTIVE_LEGACY_PENSION_IDENTITIES[key] = identity;
}
