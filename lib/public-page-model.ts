/** Reader/display contract. Type imports never load private projection dependencies. */
import type { publicCompanySummary, publicReadingSummary, publicJobSummary } from './public-page-projection';
import type { PublicCompanyPanels } from './public-company-panels';
import type { publicCitation } from './public-company-panels';
import type { ContentChange } from './reading-changes';
import { readingDeliveryFingerprint } from './reading-delivery-fingerprint';

export const PUBLIC_SOURCE_FAILURE = 'source-unavailable';

export type PublicCompanySummary = ReturnType<typeof publicCompanySummary>;
export type PublicReadingSummary = ReturnType<typeof publicReadingSummary>;
export type PublicJobSummary = ReturnType<typeof publicJobSummary>;
export type PublicCitation = ReturnType<typeof publicCitation>;
/** These are already displayed current source disclosures, never archived binding inputs. */
export type PublicSourceDisclosure = PublicCitation & { sourceDisclosure: string };
export type PublicReading = PublicReadingSummary & {
  answer: string; limitation: string; evidence: PublicSourceDisclosure[];
  sections: { id: string; title: string; text: string; kind: 'company-statement' | 'team-account' | 'context'; evidenceIds: string[] }[];
  next: PublicReadingLink[]; incoming: PublicReadingLink[];
  scopedAnswers: ReturnType<typeof import("./public-page-projection").publicScopedAnswers>;
};
export type PublicReadingLink = { id: string; companyId: string; edgeId: string; question: string; answerSummary: string; limitation: string; fromSectionId: string | null; toSectionId: string | null };
export type PublicCompany = PublicCompanySummary & {
  panels: PublicCompanyPanels | null; readingIds: string[]; sources: PublicSourceDisclosure[];
  businessFactId: string | null; salaryGap: boolean;
  icon: ReturnType<typeof import("./public-page-projection").publicCompanyIcon>;
  trend: ReturnType<typeof import("../components/hiring-trend").companyTrend>;
  overview: PublicOverview[];
  facts: { id: string; kind: import('./research').ResearchFact['kind']; text: string; referenceOn: string | null; evidenceIds: string[]; amountKrw: number | null; round: string | null }[];
  headcount: import('./research').CompanyResearch['headcount'];
};
/** The projected panel already excludes empty and invalidated history. Shared by tabs and body. */
export function hasPublicCompanyQuestions(panel: PublicCompanyPanels | null): panel is PublicCompanyPanels {
  return !!panel && (panel.questions.length > 0 || panel.history.length > 0);
}
export type PublicRecentReading = { reading: PublicReadingSummary; id: string; contentHash: string; change: ContentChange };
export function selectPublicRecentReadings(readings: readonly PublicReadingSummary[], now: Date, options: { limit?: number; perCompany?: number; kind?: ContentChange['kind'] } = {}): PublicRecentReading[] {
  const { limit = 6, perCompany = 2, kind } = options;
  const at = now.getTime(), cutoff = at - 14 * 86_400_000;
  if (!Number.isFinite(at) || limit <= 0 || perCompany <= 0) return [];
  const candidates = readings.filter(r => r.listed && !r.pending && r.contentChange && Date.parse(r.contentChange.recordedAt) <= at
    && Date.parse(r.contentChange.recordedAt) >= cutoff && (!kind || r.contentChange.kind === kind))
    .map(reading => ({ reading, id: reading.id, contentHash: reading.contentHash, change: reading.contentChange! }))
    .sort((a, b) => Date.parse(b.change.recordedAt) - Date.parse(a.change.recordedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const counts = new Map<string, number>(), seen = new Set<string>(), result: PublicRecentReading[] = [];
  for (const entry of candidates) {
    const count = counts.get(entry.reading.companyId) ?? 0;
    if (seen.has(entry.id) || count >= perCompany) continue;
    seen.add(entry.id); counts.set(entry.reading.companyId, count + 1); result.push(entry);
    if (result.length >= limit) break;
  }
  return result;
}
export function publicDiscoveryDelivery(readings: readonly PublicReadingSummary[], now: Date) {
  const current = readings.map(({ id, contentHash }) => ({ id, contentHash })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const recent = selectPublicRecentReadings(readings, now, { kind: 'added', limit: 3, perCompany: 1 });
  const hash = readingDeliveryFingerprint(current, recent);
  return { current, recent, hash };
}

export type PublicOverview = {
 label: string; value: string; note: string; sources: PublicCitation[]; caveat: string | null; dateLabel: string | null; records: string[];
 contrast: { value: string; referenceOn: string; scope: string; basis: string; sources: PublicCitation[] } | null;
};
