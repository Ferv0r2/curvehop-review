import { jobAvailabilityForSources } from "./job-availability";
import { openPublicRelease, type PublicReleaseReader } from './public-release-verification';
import type { ArtifactGet, ArtifactKind, Json } from './public-artifacts';
import type { DataReleaseRef, ReleaseContext } from './data-release-protocol';
import type { PublicCompany, PublicCompanySummary, PublicReading, PublicReadingSummary, PublicJobSummary } from './public-page-model';
import { PUBLIC_SOURCE_FAILURE } from './public-page-model';
import { companyAge } from './company-age';
import type { SourceState } from './jobs';

export type PublicJobDetail = PublicJobSummary & { description: string; links: { text: string; url: string }[];
  insights: ReturnType<typeof import('./public-page-projection').publicJobInsights>;
  postingKind: 'own' | 'other' | 'unconfirmed'; boardCompanyId: string | null; jobReadingIds: string[]; selectedReadingIds: string[];
};
export type PublicCatalog = { companies: PublicCompanySummary[]; readings: PublicReadingSummary[]; jobs: PublicJobSummary[]; sources: SourceState[]; about: import("../app/about/data").About };
export type PublicJobCatalog = Omit<PublicCatalog, 'readings'>;
export type PublicRequest = {
  releaseId: string; now: Date; snapshotAvailable?: boolean; snapshotFailure?: 'missing' | 'unreadable';
  publication: { release: DataReleaseRef; context: ReleaseContext; operationId: string | null; generation: number | null } | null;
  catalog(): Promise<PublicCatalog>;
  jobCatalog(): Promise<PublicJobCatalog>;
  about(): Promise<PublicCatalog['about']>;
  readingCatalog(): Promise<PublicReadingCatalog>;
  companyIcons(): Promise<Record<string, string>>;
  getCompany(id: string): Promise<PublicCompany | null>;
  getReading(id: string): Promise<PublicReading | null>;
  getJob(id: string): Promise<PublicJobDetail | null>;
};
export type PublicReadingCatalog = { companies: Omit<PublicCompanySummary, 'hiringAvailable' | 'boardOthers'>[]; readings: PublicReadingSummary[] };
export type PublicReadingRequest = Pick<PublicRequest, 'releaseId' | 'now' | 'getReading' | 'readingCatalog' | 'companyIcons'> & {
  getCompanyIcon(id: string): Promise<PublicCompany['icon']>;
};
export function readingRequest(request: PublicRequest): PublicReadingRequest {
  return { releaseId: request.releaseId, now: request.now, getReading: request.getReading, readingCatalog: request.readingCatalog, companyIcons: request.companyIcons,
    async getCompanyIcon(id) { return (await request.getCompany(id))?.icon ?? null; } };
}
const record = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
function fail(): never { throw new Error('PUBLIC-PAGE-SCHEMA'); }
function page<T extends { schema: 1; id: string }>(value: Record<string, Json>, id: string, fields: string[]): T {
  const p = value.page;
  if (!record(p) || p.schema !== 1 || p.id !== id || !fields.every(key => Object.hasOwn(p, key))) fail();
  // The envelope authenticates a parity-checked public schema. This cast names that
  // public schema only; it never fabricates a private domain record or source body.
  return p as unknown as T;
}
const companyFields = ['name', 'legalName', 'brand', 'color', 'sourceKeys', 'careerUrl', 'homepage', 'aliases', 'products', 'listed', 'researched', 'basics', 'foundingText', 'size', 'workplace', 'addedOn', 'searchEntry'];
const readingFields = ['companyId', 'companyName', 'companyColor', 'topic', 'question', 'preview', 'listed', 'pending', 'checkedOn', 'evidenceCount', 'contentHash', 'contentChange'];
const jobFields = ['companyId', 'company', 'initial', 'color', 'title', 'role', 'roleLabel', 'location', 'locationLabel', 'source', 'sourceBoard', 'sourceJobId', 'sourceUrl', 'roles', 'scope', 'experienceLabel', 'requiredExperience', 'products', 'listed'];

// Worker requests must finish their own started IO even when a sibling fails.
async function settleReads<T extends unknown[]>(tasks: [...T]): Promise<{[K in keyof T]: Awaited<T[K]>}> {
  const results = await Promise.allSettled(tasks);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  return results.map(result => (result as PromiseFulfilledResult<unknown>).value) as {[K in keyof T]: Awaited<T[K]>};
}

/** No global mutable current pointer. A slow old request cannot replace a newer request's release. */
export function publicRequestFromReader(reader: Pick<PublicReleaseReader, 'get' | 'list'>, releaseId: string, clock: Date): PublicRequest {
  if (!Number.isFinite(clock.getTime())) throw new Error('PUBLIC-PAGE-CLOCK');
  const now = new Date(clock.getTime());
  const details = new Map<string, Promise<Record<string, Json> | null>>();
  function get(kind: ArtifactKind, id: string) {
    const key = `${kind}:${id}`;
    if (!details.has(key)) details.set(key, reader.get(kind, id));
    return details.get(key)!;
  }
  const summaryReads = new Map<ArtifactKind, ReturnType<typeof loadSummaries>>();
  function summaries(kind: ArtifactKind) {
    if (!summaryReads.has(kind)) summaryReads.set(kind, loadSummaries(kind));
    return summaryReads.get(kind)!;
  }
  async function loadSummaries(kind: ArtifactKind) {
    const items: { id: string; summary: Record<string, Json> }[] = [];
    const first = await reader.list(kind, 0, 100);
    const total = first.total, width = first.items.length;
    if (!Number.isSafeInteger(total) || total < 0 || width > 100 || width > total || (total > 0 && width === 0)) fail();
    function append(result: typeof first, offset: number) {
      const count = Math.min(width, total - offset);
      if (result.total !== total || result.items.length !== count || result.nextOffset !== (offset + count < total ? offset + count : null)) fail();
      items.push(...result.items);
    }
    append(first, 0);
    // A bounded window, never one Promise per item/page. Settle every started IO
    // before rejecting so a failed request cannot abandon work in the Worker.
    for (let offset = width; offset < total; offset += width * 4) {
      const offsets = Array.from({length: Math.min(4, Math.ceil((total - offset) / width))}, (_, i) => offset + i * width);
      const pages = await Promise.allSettled(offsets.map(start => reader.list(kind, start, width)));
      for (let i = 0; i < pages.length; i++) {
        const result = pages[i]; if (result.status === 'rejected') throw result.reason;
        append(result.value, offsets[i]);
      }
    }
    if (items.length !== total || new Set(items.map(r => r.id)).size !== total) fail();
    const positions = items.map(row => row.summary.position);
    if (positions.some(position => typeof position !== 'number' || !Number.isSafeInteger(position) || position < 0 || position >= items.length)
      || new Set(positions).size !== items.length) fail();
    return items.sort((a, b) => Number(a.summary.position) - Number(b.summary.position));
  }
  const currentCompany = (summary: PublicCompanySummary): PublicCompanySummary => ({ ...summary, basics: { ...summary.basics, foundedAge: summary.basics.founded ? companyAge(summary.foundingText, now) : null } });
  let catalog: Promise<PublicCatalog> | undefined, jobCatalog: Promise<PublicJobCatalog> | undefined, readingCatalog: Promise<PublicReadingCatalog> | undefined;
  async function catalogMetadata() {
    const cs = await summaries('company');
    const metadata = cs.find(row => record(row.summary.catalog))?.summary.catalog;
    if (!record(metadata) || metadata.schema !== 1 || !Array.isArray(metadata.sources) || !record(metadata.about) || !record(metadata.about.stats) || !record(metadata.about.layout)) fail();
    const sources: SourceState[] = metadata.sources.map(value => {
      if (!record(value) || typeof value.provider !== 'string' || typeof value.board !== 'string' || typeof value.company !== 'string'
        || (value.status !== 'ok' && value.status !== 'error') || typeof value.checkedAt !== 'string'
        || (value.lastSuccessAt !== null && typeof value.lastSuccessAt !== 'string')) fail();
      return { provider: value.provider as SourceState['provider'], board: value.board, company: value.company, status: value.status,
        checkedAt: value.checkedAt, lastSuccessAt: value.lastSuccessAt, ...(value.status === "error" ? { error: PUBLIC_SOURCE_FAILURE } : {}), ...(value.errorCode === 'empty' ? { errorCode: 'empty' as const } : {}) };
    });
    return {sources, about: metadata.about as unknown as PublicCatalog['about'], jobAvailabilityGroups: metadata.jobAvailabilityGroups};
  }
  function readJobCatalog() { return jobCatalog ??= (async () => {
      const [cs, js, { jobAvailabilityGroups: _groups, ...metadata }] = await settleReads([summaries('company'), summaries('job'), catalogMetadata()]);
      const availability = jobAvailabilityForSources(metadata.sources, now);
      return { companies: cs.map(r => currentCompany(page<PublicCompanySummary>(r.summary, r.id, companyFields))),
        jobs: js.map(r => { const job = page<PublicJobSummary>(r.summary, r.id, jobFields);
          return { ...job, listed: job.listed && availability(job) === 'current' }; }), ...metadata };
    })(); }
  return { releaseId, now, publication: null,
    async companyIcons() {
      const companies = await summaries('company');
      // The persistent layout only needs icons, never job/reading catalogs.
      // A fresh map keeps caller mutations out of the request's summary cache.
      return Object.fromEntries(companies.flatMap(row => {
        const company = page<PublicCompanySummary>(row.summary, row.id, companyFields);
        return company.iconUrl ? [[company.id, company.iconUrl]] : [];
      }));
    },
    readingCatalog() { return readingCatalog ??= (async () => {
      const [cs, rs] = await settleReads([summaries('company'), summaries('reading')]);
      return { companies: cs.map(row => {
        const { hiringAvailable: _availability, boardOthers: _boardJobs, ...company } = currentCompany(page<PublicCompanySummary>(row.summary, row.id, companyFields));
        return company;
      }), readings: rs.map(row => page<PublicReadingSummary>(row.summary, row.id, readingFields)) };
    })(); },
    catalog() { return catalog ??= (async () => {
      const [jobs, rs] = await settleReads([readJobCatalog(), summaries('reading')]);
      return { ...jobs, readings: rs.map(r => page<PublicReadingSummary>(r.summary, r.id, readingFields)) };
    })(); },
    async about() {
      const { about, sources, jobAvailabilityGroups: groups } = await catalogMetadata();
      // Old artifacts carry no grouped clock input. Never mislabel their frozen counts as current.
      if (!Array.isArray(groups)) return { ...about, stats: { ...about.stats, postings: null, companiesWithJobs: null },
        layout: { ...about.layout, nodes: about.layout.nodes.map(n => n.kind === 'company' ? { ...n, count: null, detail: '현재 공고 수 확인 중' } : n) } };
      const counts = new Map<string, number>(), availability = jobAvailabilityForSources(sources, now);
      let total = 0;
      for (const group of groups) {
        if (!record(group) || typeof group.companyId !== 'string' || typeof group.source !== 'string' || typeof group.sourceBoard !== 'string'
          || typeof group.fetchedAt !== 'string' || (group.closesAt !== null && typeof group.closesAt !== 'string')
          || !Number.isSafeInteger(group.count) || Number(group.count) < 1) fail();
        if (availability(group as unknown as import('./job-availability').AvailabilityJob) !== 'current') continue;
        total += Number(group.count); counts.set(group.companyId, (counts.get(group.companyId) ?? 0) + Number(group.count));
      }
      return { ...about, stats: { ...about.stats,
        postings: about.stats.postings === null ? null : total,
        companiesWithJobs: about.stats.companiesWithJobs === null ? null : counts.size },
        layout: { ...about.layout, nodes: about.layout.nodes.map(node => {
          if (node.kind !== 'company' || node.count === null) return node;
          const count = counts.get(node.id.replace(/^company:/, '')) ?? 0;
          return { ...node, count, detail: node.detail.replace(/서울·판교 공고 [\d,]+건/, `서울·판교 공고 ${count.toLocaleString('ko-KR')}건`) };
        }) } };
    },
    jobCatalog: readJobCatalog,

    async getCompany(id) {
      const row = await get('company', id); if (!row) return null;
      const summary = currentCompany(page<PublicCompanySummary>(row, id, companyFields));
      if (!Array.isArray(row.readingIds) || !Array.isArray(row.sourceDisclosures) || !Object.hasOwn(row, 'panels')) fail();
      return { ...summary, readingIds: row.readingIds, panels: row.panels, sources: row.sourceDisclosures,
        overview: row.overview, icon: row.icon, trend: row.trend, businessFactId: row.businessFactId, salaryGap: row.salaryGap, facts: row.facts, headcount: row.headcount } as PublicCompany;
    },
    async getReading(id) {
      const row = await get('reading', id); if (!row) return null;
      const summary = page<PublicReadingSummary>(row, id, readingFields);
      if (typeof row.answer !== 'string' || typeof row.limitation !== 'string' || !Array.isArray(row.sourceDisclosures) || !Array.isArray(row.sections) || !Array.isArray(row.next) || !Array.isArray(row.scopedAnswers) || !Array.isArray(row.incoming)) fail();
      return { ...summary, answer: row.answer, limitation: row.limitation, evidence: row.sourceDisclosures, sections: row.sections, next: row.next, incoming: row.incoming, scopedAnswers: row.scopedAnswers } as PublicReading;
    },
    async getJob(id) {
      const row = await get('job', id); if (!row) return null;
      const stored = page<PublicJobSummary>(row, id, jobFields);
      const availability = jobAvailabilityForSources((await catalogMetadata()).sources, now)(stored);
      const summary = { ...stored, listed: stored.listed && availability === 'current' };
      if (typeof row.description !== 'string' || !Array.isArray(row.links)) fail();
      return { ...summary, description: row.description, links: row.links, insights: row.insights,
        postingKind: row.postingKind, boardCompanyId: row.boardCompanyId, jobReadingIds: row.jobReadingIds, selectedReadingIds: row.selectedReadingIds } as PublicJobDetail;
    },
  };
}
export async function openPublicRequest(release: DataReleaseRef, get: ArtifactGet, context: ReleaseContext, now: Date): Promise<PublicRequest> {
  return { ...publicRequestFromReader(await openPublicRelease(release, get, context, now), release.id, now),
    publication: { release, context, operationId: null, generation: null } };
}
