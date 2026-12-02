import type { CompanyResearch } from "./research";
import { subsidiaryFiling } from "./dart-wording";
import { subsidiaryFactId, visibleRelationsForCompany, type Relation } from "./relations";
import type { RelationsRead } from "./relations-store";

export type SubsidiaryRow = { id: string; name: string; prior: number | null; current: number | null; note: string | null };
export type SubsidiaryFiling = {
  rceptNo: string;
  period: string;
  receivedOn: string | null;
  /** "2025년 감사보고서" / "2025년 사업보고서" / "2025년 정정 사업보고서": `subsidiaryFilingTitle`, the wording the wiki also uses. */
  title: string;
  evidenceIds: string[];
  rows: SubsidiaryRow[];
};
export type CompanySubsidiaries = {
  /** Newest filing first; empty means no block. */
  filings: SubsidiaryFiling[];
  /** Facts the fact list skips: shown by the block, or retracted by a `claim` correction. */
  omittedFactIds: Set<string>;
  /** Facts a `claim` correction retracted: gone from the fact list and the timeline, never restored. */
  suppressedFactIds: Set<string>;
  /** Timeline links that point into the block instead of the omitted fact. */
  factLinks: Map<string, string>;
};

export const filingAnchor = (rceptNo: string) => `relation-filing-${rceptNo}`;

/** The display name of one of `companyId`'s organizations; null for another company's or a malformed one. */
function organizationName(relations: RelationsRead, companyId: string, id: string): string | null {
  const org = relations.pack.organizations.find(item => !!item && typeof item === "object" && item.id === id) as { scope?: unknown; names?: unknown } | undefined;
  if (!org || org.scope !== companyId || !Array.isArray(org.names)) return null;
  const name = org.names[0];
  return typeof name === "string" && name.trim() ? name : null;
}

/**
 * What the company page shows of one company's relations (brief §7). Only
 * visible `subsidiary_of` rows make a block; identity relations never do.
 * While a filing's rows are shown, the same-evidence/same-period subsidiaries
 * fact leaves the fact list and its timeline link points at the filing. Any
 * unavailability (file, company issues, every row hidden) returns the fact;
 * only valid `claim` corrections take facts away, and they stay away. Another
 * company's malformed entries never reach this company: the page never breaks
 * over relations, at worst this company's block is hidden.
 */
export function companySubsidiaries(company: CompanyResearch, relations: RelationsRead | null): CompanySubsidiaries {
  const result: CompanySubsidiaries = { filings: [], omittedFactIds: new Set(), suppressedFactIds: new Set(), factLinks: new Map() };
  if (!relations || relations.status !== "ok") return result;
  let visible;
  try { visible = visibleRelationsForCompany(relations.pack, relations, company.id); }
  catch { return result; }
  for (const id of visible.suppressedFactIds) {
    result.suppressedFactIds.add(id);
    result.omittedFactIds.add(id);
  }
  if (visible.hidden) return result;
  try { addFilings(company, relations, visible.rows, result); }
  catch { return { ...result, filings: [], omittedFactIds: new Set(result.suppressedFactIds), factLinks: new Map() }; }
  return result;
}

function addFilings(company: CompanyResearch, relations: RelationsRead, rows: Relation[], result: CompanySubsidiaries) {
  const evidence = new Map(company.evidence.map(item => [item.id, item]));
  const groups = new Map<string, SubsidiaryFiling & { orders: Map<string, number> }>();
  for (const relation of rows) {
    if (relation.type !== "subsidiary_of" || typeof relation.asOf !== "string") continue;
    const name = organizationName(relations, company.id, relation.from.id);
    const filing = subsidiaryFiling(company.id, relation, evidence);
    if (!name || !filing) continue;
    const { evidenceId, rceptNo, period, title } = filing;
    const group = groups.get(evidenceId) ?? groups.set(evidenceId, {
      rceptNo, period, receivedOn: relation.reportedOn, title, evidenceIds: [evidenceId], rows: [], orders: new Map(),
    }).get(evidenceId)!;
    const stake = relation.attributes?.stake;
    group.rows.push({ id: relation.id, name, prior: stake?.prior ?? null, current: stake?.current ?? null, note: relation.attributes?.note ?? null });
    group.orders.set(relation.id, relation.attributes?.order ?? Number.MAX_SAFE_INTEGER);
  }

  const desc = (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? "");
  result.filings = [...groups.values()]
    .sort((a, b) => desc(a.receivedOn, b.receivedOn) || desc(a.period, b.period) || desc(a.rceptNo, b.rceptNo))
    .map(({ orders, ...filing }) => ({
      ...filing,
      rows: filing.rows.toSorted((a, b) => orders.get(a.id)! - orders.get(b.id)! || a.id.localeCompare(b.id)),
    }));
  for (const filing of result.filings) {
    const factId = subsidiaryFactId(company.id, filing.period);
    const fact = company.facts.find(f => f.id === factId);
    if (!fact || result.suppressedFactIds.has(factId) || !filing.evidenceIds.every(id => fact.evidenceIds.includes(id))) continue;
    result.omittedFactIds.add(factId);
    result.factLinks.set(factId, `#${filingAnchor(filing.rceptNo)}`);
  }
}

/** The company as the fact list and the timeline see it: facts a `claim` correction retracted are gone. */
export function withoutSuppressedFacts(company: CompanyResearch, subsidiaries: CompanySubsidiaries): CompanyResearch {
  if (!subsidiaries.suppressedFactIds.size) return company;
  return { ...company, facts: company.facts.filter(fact => !subsidiaries.suppressedFactIds.has(fact.id)) };
}
