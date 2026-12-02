/** Bundled fallback only. Artifact mode never executes this raw-input path. */
import { readPublishedResearchAt, readPublishedSnapshotState } from './published-data';
import { evaluateServiceResearch, type ServiceResearchRead } from './service-research';
import { projectBundledPublicRows } from './public-projection';
import { isVacancy } from './eligibility';
import { projectJob, providers, type SourceState } from './jobs';
import { aboutData } from '../app/about/data';
import { freezeData } from './immutable-data';
import type { ArtifactRow } from './public-artifacts';
import type { Snapshot } from './store';
import { publicRequestFromReader, readingRequest, type PublicRequest } from './public-runtime-reader';

const cache = new WeakMap<object, WeakMap<object, Map<string, ArtifactRow[]>>>();
const empty: Snapshot = freezeData({ version: 1, jobs: [], sources: [] });
type Research = Extract<ServiceResearchRead, { status: 'ok' }>;
const sourceValid = (source: SourceState) => !!source && typeof source.board === 'string' && typeof source.company === 'string'
  && (source.provider === undefined || providers.includes(source.provider)) && (source.status === 'ok' || source.status === 'error')
  && typeof source.checkedAt === 'string' && (source.lastSuccessAt === null || typeof source.lastSuccessAt === 'string');
function rowsFor(research: Research, snapshot: Snapshot, now: Date, options: { available: boolean; hiringSnapshot: Snapshot | null; narrow?: boolean }) {
  const key = `${now.toISOString().slice(0, 10)}:${new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 7)}:${options.available}:${!!options.narrow}`;
  let snapshots = cache.get(research); if (!snapshots) cache.set(research, snapshots = new WeakMap());
  let variants = snapshots.get(snapshot); if (!variants) snapshots.set(snapshot, variants = new Map());
  let rows = variants.get(key);
  if (!rows) {
    const jobs = snapshot.jobs.filter(job => { try { isVacancy(job); projectJob(job); return true; } catch { return false; } });
    const sources = snapshot.sources.filter(sourceValid);
    const evaluated = evaluateServiceResearch({ status: 'ok', pack: research.rawPack, ...(research.timeIssues ? { timeIssues: research.timeIssues } : {}) }, research.relationsInput, now);
    rows = projectBundledPublicRows({ ...snapshot, jobs, sources }, evaluated, options.hiringSnapshot);
    const first = rows.find(row => row.kind === 'company');
    if (first && !options.available) {
      const metadata = first.summary.catalog;
      if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) metadata.about = JSON.parse(JSON.stringify(aboutData(evaluated, null)));
    }
    freezeData(rows);
    variants.set(key, rows);
  }
  return rows;
}
function requestFor(rows: ArtifactRow[], research: Research, now: Date) {
  return publicRequestFromReader({
    async get(kind, id) { return rows.find(row => row.kind === kind && row.id === id)?.detail ?? null; },
    async list(kind, offset = 0, limit = 100) {
      const selected = rows.filter(row => row.kind === kind);
      return { items: selected.slice(offset, offset + limit).map(row => ({ id: row.id, summary: row.summary })), total: selected.length,
        nextOffset: offset + limit < selected.length ? offset + limit : null };
    },
  }, `bundled:${research.evaluatedAt}`, now);
}
export async function readBundledPublicRequest(now: Date): Promise<PublicRequest> {
  const [research, state] = await Promise.all([readPublishedResearchAt(now), readPublishedSnapshotState().catch(() => null)]);
  if (research.status !== 'ok') throw new Error('PUBLIC-RESEARCH-UNAVAILABLE');
  const snapshot = state?.snapshot ?? empty;
  const malformed = snapshot.sources.some(s => !sourceValid(s)) || snapshot.jobs.some(job => { try { isVacancy(job); projectJob(job); return false; } catch { return true; } });
  const snapshotFailure = !state || malformed ? 'unreadable' as const : !state.available ? 'missing' as const : undefined;
  const rows = rowsFor(research, snapshot, now, { available: !!state?.available && !malformed, hiringSnapshot: state?.snapshot ?? null });
  const request = requestFor(rows, research, now);
  return { ...request, snapshotAvailable: !!state?.available, snapshotFailure,
    async getJob(id: string) {
      if (!state) throw new Error('PUBLIC-SNAPSHOT-UNREADABLE');
      // Match legacy detail isolation: reject only the malformed requested row.
      const raw = snapshot.jobs.find(job => job?.id === id);
      if (raw) { isVacancy(raw); projectJob(raw); }
      return request.getJob(id);
    },
  };
}

/** Research body, citations, navigation and icons never wait for optional job-file I/O. */
export async function readBundledReadingRequest(now: Date) {
  const research = await readPublishedResearchAt(now);
  if (research.status !== 'ok') throw new Error('PUBLIC-RESEARCH-UNAVAILABLE');
  return readingRequest(requestFor(rowsFor(research, empty, now, { available: false, hiringSnapshot: null, narrow: true }), research, now));
}
export async function readBundledAbout(now: Date) {
  const [research, jobs] = await Promise.all([readPublishedResearchAt(now), readPublishedSnapshotState().catch(() => null)]);
  if (research.status !== 'ok') return { ...aboutData(research, jobs?.available ? jobs.snapshot : null), available: false, now };
  const rows = rowsFor(research, jobs?.snapshot ?? empty, now, { available: !!jobs?.available, hiringSnapshot: jobs?.snapshot ?? null });
  return { ...await requestFor(rows, research, now).about(), available: true, now };
}
