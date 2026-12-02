import { PUBLIC_SOURCE_FAILURE } from "./public-page-model";
import { financialSourceDetail } from "./company-fact-presentation";
import { aboutData } from "../app/about/data";
import { jobReadings } from './job-readings';
import { postingCompanyOf } from './posting-company';
import { boardCompanyForJob } from './companies';
import { companyTrend } from "../components/hiring-trend";
import { questionView } from './question-view';
import { publicCompanySummary, publicJobSummary, publicReadingSummary, publicScopedAnswers, publicJobInsights, publicCompanyIcon } from "./public-page-projection";
import { companies, type Identity } from "./companies";
import { companyListing } from "./company-listing";
import { companySubsidiaries, withoutSuppressedFacts } from "./company-subsidiaries";
import { companyBusinessIntro, companyOverview } from "./company-overview";
import { isVacancy } from "./eligibility";
import { projectJobForRoster } from "./jobs";
import { readingItems } from "./reading";
import { questionNextReadings } from "./reading-journey";
import { publicCitation as citation, publicSourceDisclosure, publicCompanyPanelContext, projectCompanyPanels } from "./public-company-panels";
import type { ServiceResearchRead } from "./service-research";
import type { Snapshot } from "./store";
import { ArtifactError, type ArtifactRow, type Json } from "./public-artifacts";

/**
 * Explicit public page DTOs compiled from the validated, corrected service view.
 * Input must be the corrected service view from a fixed validationTime; the caller binds its day/hash.
 * Existing functions decide visibility, copy and role classification. Every persisted field is picked.
 * Public release verification and promotion remain the publication authority.
 */
export function projectPublicRows(snapshot: Snapshot, research: ServiceResearchRead, options: { roster?: readonly Identity[] } = {}): ArtifactRow[] {
  if (research.status !== "ok" || research.relationsInput.status !== "ok" || research.relationsInput.missing)
    throw new ArtifactError("PROJECTION-INPUT", "Readable research and correction inputs are required");
  return projectReadableRows(snapshot, research, options);
}
/** Local bundled presentation keeps legacy unavailable-relations fallback; never a release compiler entry. */
export function projectBundledPublicRows(snapshot: Snapshot, research: Extract<ServiceResearchRead, { status: "ok" }>, hiringSnapshot: Snapshot | null = snapshot) {
  return projectReadableRows(snapshot, research, { hiringSnapshot });
}
function projectReadableRows(snapshot: Snapshot, research: Extract<ServiceResearchRead, { status: "ok" }>, options: { roster?: readonly Identity[]; hiringSnapshot?: Snapshot | null }): ArtifactRow[] {
  const roster = options.roster ?? companies;
  const pack = research.pack, eligible = companyListing(pack, roster).eligibleIds, readings = readingItems(pack, roster);
  const hiringSnapshot = options.hiringSnapshot === undefined ? snapshot : options.hiringSnapshot;
  const panels = publicCompanyPanelContext(hiringSnapshot, research, roster);
  const rows: ArtifactRow[] = [];
  for (const identity of roster) {
    const company = pack.companies.find(c => c.id === identity.id);
    const summary = { id: identity.id, name: identity.name, color: identity.color,
      summary: company?.summary ?? "", listed: eligible.has(identity.id),
      page: publicCompanySummary(identity, company, readings, eligible.has(identity.id), research.pendingGuideIds, hiringSnapshot, panels.now) };
    const raw = research.rawPack.companies.find(c => c.id === identity.id);
    const shown = company && raw ? withoutSuppressedFacts(company, companySubsidiaries(raw, panels.relations)) : company;
    const overview = companyOverview(shown).map(f => ({
      label: f.label, value: f.value, note: f.note, sources: f.sources.map(citation),
      caveat: f.caveat ?? null, dateLabel: f.dateLabel ?? null, records: [...(f.records ?? [])],
      contrast: f.contrast ? { value: f.contrast.value, referenceOn: f.contrast.referenceOn,
        scope: f.contrast.scope, basis: f.contrast.basis, sources: f.contrast.sources.map(citation) } : null,
    }));
    rows.push({ kind: "company", id: identity.id, summary, detail: { ...summary,
      legalName: identity.legalName, brand: identity.brand, overview, icon: publicCompanyIcon(identity, company),
      businessFactId: companyBusinessIntro(shown)?.fact.id ?? null,
      salaryGap: company?.gaps.some(g => g.field === "salary") ?? false,
      trend: companyTrend(snapshot.trend, identity.sourceKeys),
      panels: projectCompanyPanels(identity, panels),
      readingIds: readings.filter(r => r.companyId === identity.id).map(r => r.id),
      facts: (company?.facts ?? []).map(f => ({ id: f.id, kind: f.kind, text: f.text, referenceOn: f.referenceOn,
        evidenceIds: [...f.evidenceIds], amountKrw: f.amountKrw ?? null, round: f.round ?? null })),
      headcount: (company?.headcount ?? []).map(h => ({ id: h.id, entityId: h.entityId, scope: h.scope, measurement: h.measurement,
        unit: h.unit, value: h.value, approximate: h.approximate, referenceOn: h.referenceOn, referenceBasis: h.referenceBasis, evidenceIds: [...h.evidenceIds] })),
      sources: (company?.evidence ?? []).map(citation),
      sourceDisclosures: (summary.page.researched ? company?.evidence ?? [] : []).map(e => ({ ...citation(e), sourceDisclosure: publicSourceDisclosure(e) })),
    } });
  }
  const journeys = new Map(readings.map(reading => [reading.id, questionNextReadings(pack, reading.id,
    { knowledgeReady: research.readingConnectionsReady, allowedCompanyIds: eligible, roster })]));
  const publicLink = ({ reading: next, edge }: ReturnType<typeof questionNextReadings>[number]) => ({
    id: next.id, companyId: next.companyId, edgeId: edge.id, question: edge.proposal.question,
    answerSummary: edge.proposal.answerSummary, limitation: edge.proposal.limitation,
    fromSectionId: edge.proposal.from.sectionId, toSectionId: edge.proposal.to.sectionId,
  });
  for (const reading of readings) {
    const summary = { id: reading.id, companyId: reading.companyId, companyName: reading.companyName, companyColor: reading.companyColor,
      topic: reading.topic, question: reading.question, preview: reading.preview, listed: eligible.has(reading.companyId),
      page: publicReadingSummary(reading, eligible.has(reading.companyId), research.pendingGuideIds.includes(reading.id)) };
    rows.push({ kind: "reading", id: reading.id, summary, detail: { ...summary,
      scopedAnswers: reading.company.questionAssessment ? publicScopedAnswers(reading, questionView(research.rawPack, reading.companyId, { relations: research.relationsInput, roster, validationTime: panels.now })) : [],
      answer: reading.answer, limitation: reading.limitation, evidence: reading.evidence.map(citation),
      sourceDisclosures: reading.evidence.map(e => ({ ...citation(e), sourceDisclosure: publicSourceDisclosure(e) })),
      sections: (reading.sections ?? []).map(s => ({ id: s.id, title: s.title, text: s.text, kind: s.kind, evidenceIds: [...s.evidenceIds] })),
      next: journeys.get(reading.id)!.map(publicLink),
      incoming: [...journeys.values()].flat().filter(item => item.reading.id === reading.id).map(publicLink),
    } });
  }
  for (const raw of snapshot.jobs) {
    if (!isVacancy(raw)) continue;
    const job = projectJobForRoster(raw, roster);
    const summary = { id: job.id, companyId: job.companyId ?? null, company: job.company, title: job.title, role: job.role,
      roleLabel: job.roleLabel, location: job.location, locationLabel: job.locationLabel, tags: [...job.tags],
      experience: job.experience, salary: job.salary, listed: !!job.companyId && eligible.has(job.companyId),
      page: publicJobSummary(job, roster, !!job.companyId && eligible.has(job.companyId)) };
    const source = snapshot.sources.find(s => (s.provider ?? "greenhouse") === job.source && s.board === job.sourceBoard);
    const storySelection = jobReadings(readings.filter(r => r.companyId === job.companyId), job.companyId ?? "", job);
    const detail: Record<string, Json> = { ...summary, insights: publicJobInsights(job),
      postingKind: postingCompanyOf(job).kind, boardCompanyId: boardCompanyForJob(job, roster)?.id ?? null,
      jobReadingIds: storySelection.posting.map(r => r.id), selectedReadingIds: storySelection.selected.map(r => r.id), description: job.description, sourceUrl: job.sourceUrl,
      updatedAt: job.updatedAt, fetchedAt: job.fetchedAt, firstSeenAt: job.firstSeenAt ?? null,
      workplaceType: job.workplaceType ?? null, links: (job.links ?? []).map(l => ({ text: l.text, url: l.url })),
      sourceObservation: source ? { status: source.status, errorCode: source.errorCode ?? null, checkedAt: source.checkedAt, lastSuccessAt: source.lastSuccessAt } : null,
    };
    rows.push({ kind: "job", id: job.id, summary, detail });
  }
  // Storage is indexed by ID; preserve the canonical editorial/source order separately.
  for (const kind of ['company', 'reading', 'job'] as const) {
    rows.filter(row => row.kind === kind).forEach((row, position) => { row.summary.position = position; });
  }
  const availabilityGroups = new Map<string, { companyId: string; source: string; sourceBoard: string; fetchedAt: string; closesAt: string | null; count: number }>();
  for (const row of rows) if (row.kind === 'job' && row.summary.listed) {
    const job = row.summary.page as Record<string, Json>;
    const group = { companyId: String(job.companyId), source: String(job.source), sourceBoard: String(job.sourceBoard),
      fetchedAt: String(job.fetchedAt), closesAt: typeof job.closesAt === 'string' ? job.closesAt : null, count: 0 };
    const key = JSON.stringify(group), existing = availabilityGroups.get(key) ?? group;
    existing.count++; availabilityGroups.set(key, existing);
  }
  const first = rows.find(row => row.kind === "company");
  if (first) first.summary.catalog = {
    schema: 1, about: JSON.parse(JSON.stringify(aboutData(research, snapshot, roster))), jobAvailabilityGroups: [...availabilityGroups.values()], sources: snapshot.sources.map(s => ({ provider: s.provider ?? "greenhouse", board: s.board,
      company: s.company, status: s.status, ...(s.status === "error" ? { error: PUBLIC_SOURCE_FAILURE } : {}), errorCode: s.errorCode ?? null, checkedAt: s.checkedAt, lastSuccessAt: s.lastSuccessAt })),
  };
  const ids = new Map(["company", "job", "reading"].map(kind => [kind, new Set(rows.filter(r => r.kind === kind).map(r => r.id))]));
  for (const row of rows) {
    if (row.kind === "reading") {
      if (!ids.get("company")!.has(String(row.detail.companyId))) throw new ArtifactError("PROJECTION-REFERENCE", "Unknown reading company");
      for (const next of row.detail.next as { id: string }[]) if (!ids.get("reading")!.has(next.id)) throw new ArtifactError("PROJECTION-REFERENCE", "Unknown next reading");
    }
  }
  return rows;
}
