import type { Identity } from './companies';
import { companySubsidiaries, withoutSuppressedFacts } from './company-subsidiaries';
import { financialPresentation, financialSourceDetail } from './company-fact-presentation';
import { headcountTimeline } from './headcount-timeline';
import { companyResearchTimeline } from './research-order';
import { citedSources } from './research-labels';
import { resolveFactTimes, type ResolvedTime } from './time-axis';
import { resolveRegistryRelations } from './relations-store';
import { questionView } from './question-view';
import { questionPresentation } from './question-presentation';
import { publicResearchCaveat } from './research-public-copy';
import { joinCompanyJobs, onboardingIdentityOnly, type Evidence } from './research';
import type { ServiceResearchRead } from './service-research';
import type { Snapshot } from './store';
import { ArtifactError } from './public-artifacts';

/** Citation fields only. Generic archived excerpts and unknown properties never cross this boundary. */
export const publicCitation = (e: Evidence) => ({ id: e.id, title: e.title, url: e.url, publisher: e.publisher,
  kind: e.kind, access: e.access, publishedOn: e.publishedOn, checkedOn: e.checkedOn });

/** Public source drawers show the source description; collector audit digests stay private. */
export const publicSourceDisclosure = (e: Evidence) => e.excerpt
  .replace(/\s*(?:수집 원문 기록|응답 기록|파일|원본) SHA-256\s*:?\s*[a-f0-9]{64}[.]?/gi, '').trim();

export function projectionClock(research: Extract<ServiceResearchRead, { status: 'ok' }>): Date {
  const value = research.evaluatedAt;
  if (!value || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value)
    throw new ArtifactError('PROJECTION-CLOCK', 'A validated service evaluation timestamp is required');
  return new Date(value);
}

const publicTime = (t: ResolvedTime) => ({ kind: t.kind, origin: t.origin, occurredOn: t.occurredOn,
  asOf: t.asOf, validFrom: t.validFrom, validTo: t.validTo, publishedOn: t.publishedOn, checkedOn: t.checkedOn,
  supersedes: [...t.supersedes], supersededBy: [...t.supersededBy], sortKey: t.sortKey, placeOn: t.placeOn, placeBasis: t.placeBasis });

/** One release/clock, public fields only. This is a shadow model, not runtime publication authority. */
export function publicCompanyPanelContext(snapshot: Snapshot | null, research: Extract<ServiceResearchRead, { status: 'ok' }>, roster: readonly Identity[]) {
  const now = projectionClock(research);
  const input = research.relationsInput;
  const resolved = resolveRegistryRelations(input.status === 'ok' ? input.file : null, research.rawPack, now);
  const relations = { ...resolved, status: input.status !== 'ok' || resolved.fileIssues.length ? 'invalid' as const : 'ok' as const };
  return { snapshot, research, roster, now, relations };
}

export function projectCompanyPanels(identity: Identity, context: ReturnType<typeof publicCompanyPanelContext>) {
  const { research, roster, now, relations, snapshot } = context;
  const company = research.pack.companies.find(c => c.id === identity.id);
  const raw = research.rawPack.companies.find(c => c.id === identity.id);
  if (!company || !raw || onboardingIdentityOnly(company)) return null;
  const subsidiaries = companySubsidiaries(raw, relations);
  const shown = withoutSuppressedFacts(company, subsidiaries);
  const times = resolveFactTimes(raw);
  const chart = headcountTimeline(shown, now, times);
  const jobs = joinCompanyJobs(identity, snapshot, now).jobs;
  const view = questionView(research.rawPack, identity.id, { jobs, relations: research.relationsInput, roster, validationTime: now });
  const presentation = questionPresentation(view, research.pack, jobs, roster);
  return {
    questions: presentation.questions.map(({ question, claims, readings, jobs: linkedJobs }) => ({
      id: question.questionId, title: question.question,
      claims: claims.map(f => ({ id: f.facetId, text: f.claim,
        caveat: publicResearchCaveat(f.publicCaveat ?? f.limitation),
        scope: { entity: f.scope.entity, geography: f.scope.geography, role: f.scope.role, jobId: f.scope.jobId, referenceOn: f.scope.referenceOn },
        sources: citedSources(company, f.evidenceIds).map(publicCitation) })),
      readingIds: readings.map(r => r.id), jobIds: linkedJobs.map(j => j.id),
    })),
    history: presentation.history.slice().reverse().map(r => ({
      id: r.id, recordedAt: r.recordedAt, hasCorrections: r.invalidatedFactIds.length > 0 || r.invalidatedGuideIds.length > 0,
      facts: r.facts.map(f => ({ id: f.id, text: f.text, referenceOn: f.referenceOn,
        sources: f.evidenceIds.flatMap(id => { const e = r.evidence.find(e => e.id === id); return e ? [publicCitation(e)] : []; }) })),
      guides: r.guides.map(g => ({ id: g.id, question: g.question, answer: g.answer, limitation: publicResearchCaveat(g.limitation),
        sources: g.evidenceIds.flatMap(id => { const e = r.evidence.find(e => e.id === id); return e ? [publicCitation(e)] : []; }) })),
    })),
    financials: shown.facts.flatMap(fact => {
      const f = financialPresentation(identity.id, fact, citedSources(shown, fact.evidenceIds));
      return f ? [{ factId: fact.id, title: f.title, document: f.document, basis: f.basis, publishedOn: f.publishedOn,
        metrics: f.metrics.map(m => ({ label: m.label, value: m.value })), equity: f.equity.map(e => ({ period: e.period, value: e.value })),
        caveat: f.caveat, sources: f.sources.map(publicCitation),
        // These exact disclosures already render in CompanyFinancials; other excerpts remain excluded.
        details: f.sources.filter(s => s.excerpt).map(s => ({ sourceId: s.id, text: financialSourceDetail(s) })),
      }] : [];
    }),
    subsidiaries: {
      filings: subsidiaries.filings.map(f => ({ anchor: `relation-filing-${f.rceptNo}`, period: f.period, receivedOn: f.receivedOn,
        title: f.title, sources: citedSources(raw, f.evidenceIds).map(publicCitation),
        rows: f.rows.map(r => ({ id: r.id, name: r.name, prior: r.prior, current: r.current, note: r.note })) })),
      omittedFactIds: [...subsidiaries.omittedFactIds],
      factLinks: [...subsidiaries.factLinks].map(([factId, href]) => ({ factId, href })),
    },
    order: companyResearchTimeline(shown, times).map(entry => ({ kind: entry.kind, id: entry.value.id })),
    times: shown.facts.flatMap(f => { const t = times.get(f.id); return t ? [{ factId: f.id, ...publicTime(t) }] : []; }),
    timeline: chart ? {
      months: chart.months.map(m => ({ month: m.month, value: m.value })), first: chart.first ?? null, last: chart.last,
      revised: chart.revised, lanes: chart.lanes, chartedIds: [...chart.chartedIds],
      observations: chart.observations.map(o => ({ id: o.id, month: o.month, value: o.value,
        checkedOn: o.checkedOn, charted: o.charted, sources: o.sources.map(publicCitation) })),
      events: chart.events.map(e => ({ factId: e.fact.id, text: e.fact.text, number: e.number, date: e.date, basis: e.basis,
        time: publicTime(e.time), x: e.x, sources: e.sources.map(publicCitation),
        sourceDisclosures: e.sources.map(s => ({ ...publicCitation(s), sourceDisclosure: publicSourceDisclosure(s) })) })),
      markers: chart.markers.map(m => ({ x: m.x, lane: m.lane, label: m.label, factId: m.factId, align: m.align })),
    } : null,
  };
}
export type PublicCompanyPanels = NonNullable<ReturnType<typeof projectCompanyPanels>>;
