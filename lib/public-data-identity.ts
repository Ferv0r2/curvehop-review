import research from "../data/company-research.json";
import { publicDataIdentitiesFrom } from "./public-data-identity-shape";
export { publicDataIdentitiesFrom, validPublicDataIdentity, type PublicDataIdentity } from "./public-data-identity-shape";

// Collection-side registry. Display/validation callers import the shape module.
export const publicDataIdentities = publicDataIdentitiesFrom(research.companies);
