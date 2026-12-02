import { servableCompanyIcon } from './company-icon-collector';
import { registeredCompanies } from './discovered-sources';
import { discoveredCompanies, discoveredEntries } from './sources';
const bundledRegistrations = new Map(registeredCompanies({ version: 1, sources: discoveredEntries, companies: discoveredCompanies }).map(entry => [entry.id, entry.receipt.hash]));
export function publicCompanyIcon(identity: Identity, company: CompanyResearch | undefined) {
  const token = identity.registrationHash !== undefined ? identity.registrationHash : bundledRegistrations.get(identity.id);
  const icon = company?.icon;
  return servableCompanyIcon(icon, company?.onboarding?.discoveryReceiptHash, token)
    ? { token: token!, base64: icon.base64, sha256: icon.sha256, mime: icon.mime, width: icon.width, height: icon.height } : null;
}
import { hasSourcedBusiness } from './company-listing';
import { withoutResearchProcess } from './research-process-sentences';
import { readingScopedAnswers } from './question-presentation';
import { publicResearchCaveat } from './research-public-copy';
/** Offline presentation projection. Never import this module from an artifact reader. */
import { companiesAddedOn, type Identity } from './companies';
import { businessLine } from './company-stats';
import { companyBasics } from './company-basics';
import { companyOverview } from './company-overview';
import { sizeBand, workplacePension } from './company-size';
import { companySearchEntry } from './company-search-entry';
import { boardOtherJobs, joinCompanyJobs, onboardingIdentityOnly, type CompanyResearch } from './research';
import { roleLabels, projectJobForRoster, type Job } from './jobs';
import { experienceBrief, requiredFloor } from './experience-brief';
import { readingCheckedOn, type Reading } from './reading';
import { readingContentHash } from './reading-discovery';
import { contentChangeShape, guideContentHash } from './reading-changes';

export function publicIdentity(identity: Identity) {
  return { id: identity.id, name: identity.name, legalName: identity.legalName, brand: identity.brand,
    color: identity.color, sourceKeys: [...identity.sourceKeys], careerUrl: identity.careerUrl,
    homepage: identity.homepage ?? null, aliases: [...identity.aliases ?? []], products: [...identity.products ?? []] };
}
export function publicCompanySummary(identity: Identity, company: CompanyResearch | undefined, readings: readonly Reading[], listed: boolean, pending: readonly string[], snapshot: import('./store').Snapshot | null, now: Date) {
  const icon = publicCompanyIcon(identity, company);
  const hiringAvailable = joinCompanyJobs(identity, snapshot, now).status !== "unavailable";
  return { schema: 1 as const, ...publicIdentity(identity), iconUrl: icon ? `/api/company-icons/${identity.id}?source=${icon.token}` : null, hiringAvailable,
    boardOthers: (hiringAvailable && identity.sourceKeys.length ? boardOtherJobs(identity, snapshot) : []).map(g => ({ company: g.company, confirmed: g.confirmed, jobIds: g.jobs.map(j => j.id) })), businessLine: businessLine(company, readings.find(r => r.id === `${identity.id}-overview-story`)?.answer), summary: company?.summary ?? '', listed,
    researched: !!company && !onboardingIdentityOnly(company),
    hasSourcedBusiness: !!company && hasSourcedBusiness(company), about: company ? withoutResearchProcess(company.summary) : "", basics: { ...companyBasics(company), foundedAge: null as string | null },
    foundingText: companyOverview(company)[0].value,
    size: sizeBand(company), workplace: workplacePension(company), addedOn: identity.addedOn !== undefined ? identity.addedOn : companiesAddedOn.get(identity.id) ?? null,
    searchEntry: companySearchEntry(identity, readings, pending) };
}
export function publicReadingSummary(reading: Reading, listed: boolean, pending: boolean) {
  const guide = reading.company.guides?.find(g => g.id === reading.id);
  const stamp = guide?.contentChange;
  // Prove content identity offline; future/expiry eligibility is evaluated by the request clock.
  const contentChange = guide && contentChangeShape(stamp) && stamp.contentHash === guideContentHash(guide)
    ? { version: stamp.version, kind: stamp.kind, recordedAt: stamp.recordedAt, contentHash: stamp.contentHash } : null;
  return { schema: 1 as const, id: reading.id, companyId: reading.companyId, companyName: reading.companyName,
    companyColor: reading.companyColor, topic: reading.topic, question: reading.question, preview: reading.preview,
    listed, pending, checkedOn: readingCheckedOn(reading) ?? null, evidenceCount: reading.evidence.length,
    contentHash: readingContentHash(reading), contentChange };
}
export function publicJobSummary(raw: Job, roster: readonly Identity[], listed: boolean) {
  const job = projectJobForRoster(raw, roster), insights = job.insights!;
  const identity = roster.find(c => c.id === job.companyId);
  const products = (identity?.products ?? []).filter(product => {
    const escaped = product.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(/^[\x20-\x7e]+$/.test(product) ? `\\b${escaped}\\b` : escaped, 'i').test(`${job.title}\n${job.description}`);
  });
  return { schema: 1 as const, id: job.id, companyId: job.companyId ?? null, company: job.company,
    initial: job.initial, color: job.color, title: job.title, role: job.role, roleLabel: job.roleLabel,
    location: job.location, locationLabel: job.locationLabel, tags: [...job.tags], experience: job.experience, salary: job.salary,
    source: job.source, sourceBoard: job.sourceBoard, sourceJobId: job.sourceJobId, sourceUrl: job.sourceUrl,
    fetchedAt: job.fetchedAt, closesAt: job.closesAt ?? null, updatedAt: job.updatedAt, firstSeenAt: job.firstSeenAt ?? null,
    workplaceType: job.workplaceType ?? null, roles: [...insights.roles], scope: insights.scope,
    experienceLabel: experienceBrief(insights), requiredExperience: requiredFloor(insights), products, listed };
}

/** Already-visible role claims and labels, without their assessment/binding records. */
export function publicScopedAnswers(reading: Reading, view: ReturnType<typeof import('./question-view').questionView>) {
  return readingScopedAnswers(view, reading.id).flatMap(group => {
    const s = group.scope;
    const role = s.role && Object.hasOwn(roleLabels, s.role) ? roleLabels[s.role as keyof typeof roleLabels] : s.role;
    const posting = reading.company.questionAssessment?.jobs?.find(job => job.id === s.jobId);
    const entity = s.entity === reading.companyId ? reading.companyName : s.entity && !/^(?:le-|org-|workplace-)/.test(s.entity) ? s.entity : null;
    const geography = ({ seoul: '서울', pangyo: '판교', global: '글로벌', remote: '원격', domestic: '국내' } as Record<string, string>)[s.geography ?? ''] ?? s.geography;
    const sources = new Map(reading.evidence.map(e => [e.id, e]));
    const answers = group.answers.filter(a => typeof a.facet.publicCaveat === 'string' && a.facet.evidenceIds.length && a.facet.evidenceIds.every(id => sources.has(id)))
      .map(({ label, facet }) => ({ id: facet.facetId, label, claim: facet.claim, caveat: publicResearchCaveat(facet.publicCaveat!),
        sources: facet.evidenceIds.map(id => { const source = sources.get(id)!; return { id, title: source.title, publisher: source.publisher }; }) }));
    return answers.length ? [{ key: group.key, title: posting?.title ?? role ?? '직무를 특정하지 않은 내용',
      scopeLabel: [entity, geography, posting ? role : null].filter(Boolean).join(' · '), referenceOn: s.referenceOn, answers }] : [];
  });
}

export function publicJobInsights(job: Job) {
  const i = job.insights!;
  return { sections: { duties: [...i.sections.duties], required: [...i.sections.required], preferred: [...i.sections.preferred] },
    stack: [...i.stack], items: { duties: [...i.items.duties], required: [...i.items.required], preferred: [...i.items.preferred] },
    conditions: [...i.conditions], roles: [...i.roles], scope: i.scope,
    evidence: i.evidence.map(e => ({ role: e.role, text: e.text })),
    experience: i.experience.map(e => ({ kind: e.kind, text: e.text, evidence: e.evidence,
      ...(e.role ? { role: e.role } : {}), ...(e.fromTitle ? { fromTitle: true as const } : {}) })) };
}
