import { publicDataIdentities, validPublicDataIdentity, type PublicDataIdentity } from "./public-data-identity";
import { LEGACY_PENSION_IDENTITIES, ACTIVE_LEGACY_PENSION_IDENTITIES, type PensionIdentity } from "./pension-legacy-registry";
export { LEGACY_PENSION_IDENTITIES, ACTIVE_LEGACY_PENSION_IDENTITIES, pensionRosterReview, type PensionIdentity, type PensionRosterReview } from "./pension-legacy-registry";

// CSV receipts bind to the reviewed snapshots only. API enrollment must not
// change their replay config or introduce strict identities into the legacy matcher.
export const PENSION_IDENTITIES: Readonly<Record<string, PensionIdentity>> = { ...LEGACY_PENSION_IDENTITIES };
export const ACTIVE_PENSION_IDENTITIES: Record<string, PensionIdentity> = { ...ACTIVE_LEGACY_PENSION_IDENTITIES };

/** No timestamp/DART fields: appending independent DART enrollment cannot change pension receipt hashes. */
export function pensionIdentityFrom(companyId: string, value: PublicDataIdentity): PensionIdentity {
  if (!validPublicDataIdentity(value) || !value.pension) throw new Error("PENSION_MAPPING_INVALID");
  return {companyId,name:value.legalName,prefix:value.businessNumber.slice(0,6),address:value.address,identityEvidence:value.identityEvidence,strictAddress:true,
    ...(value.pension.addressRule ? {addressRule:value.pension.addressRule} : {})};
}
export function pensionIdentityFor(key:string, company:{id:string;publicDataIdentity?:PublicDataIdentity}): PensionIdentity | undefined {
  if (company.publicDataIdentity?.pension?.mapping === key) return pensionIdentityFrom(company.id,company.publicDataIdentity);
  return PENSION_IDENTITIES[key];
}
for (const [companyId, value] of Object.entries(publicDataIdentities)) {
  if (!value.pension) continue;
  const key = value.pension.mapping;
  if (PENSION_IDENTITIES[key] || Object.values(ACTIVE_PENSION_IDENTITIES).some(i=>i.companyId===companyId)) throw new Error("PENSION_MAPPING_COLLISION");
  const identity = pensionIdentityFrom(companyId,value);
  (PENSION_IDENTITIES as Record<string,PensionIdentity>)[key] = identity;
  ACTIVE_PENSION_IDENTITIES[key] = identity;
}
