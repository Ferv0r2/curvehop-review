import { createHash } from 'node:crypto';
import { artifactJson, openArtifacts, ARTIFACT_MAX_BYTES, type ArtifactGet, type ArtifactRef, type ArtifactRow, type ArtifactKind, type Json } from './public-artifacts';
import { openPublicTemporalArtifacts } from './public-temporal-reader';
import type { PublicTemporalProjection } from './public-temporal-contract';
import type { DataReleaseRef, ReleaseContext, ReleaseEvidence } from './data-release-protocol';

/** Public release envelope. Publication authorization remains with the main/CI coordinator. */
export type PublicReleaseDescriptor = {
  schema: 1;
  manifest: ArtifactRef;
  format: 'point-in-time' | 'temporal';
  evaluatedAt: string;
  inputHash: string;
  sourceCommit: string;
  appFingerprint: string;
};
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const validAt = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
function fail(code: string): never { throw new Error(code); }
function descriptor(value: unknown): PublicReleaseDescriptor {
  if (!record(value) || !exact(value, ['schema', 'manifest', 'format', 'evaluatedAt', 'inputHash', 'sourceCommit', 'appFingerprint'])) fail('RELEASE-SCHEMA');
  const m = value.manifest;
  if (value.schema !== 1 || !['point-in-time', 'temporal'].includes(String(value.format)) || !validAt(value.evaluatedAt) ||
    !hash(value.inputHash) || !hash(value.appFingerprint) || typeof value.sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(value.sourceCommit) ||
    !record(m) || !exact(m, ['key', 'hash', 'bytes']) || !hash(m.hash) || m.key !== `objects/${m.hash}.json` ||
    !Number.isSafeInteger(m.bytes) || (m.bytes as number) < 1 || (m.bytes as number) > ARTIFACT_MAX_BYTES) fail('RELEASE-SCHEMA');
  return value as unknown as PublicReleaseDescriptor;
}
export function buildPublicRelease(input: Omit<PublicReleaseDescriptor, 'schema'>) {
  const value = descriptor({ schema: 1, ...input });
  const bytes = new TextEncoder().encode(artifactJson(value)), id = sha(bytes);
  const ref: ArtifactRef = { key: `objects/${id}.json`, hash: id, bytes: bytes.length };
  const release: DataReleaseRef = { id, schema: 1, sourceCommit: value.sourceCommit, inputHash: value.inputHash };
  return { ref, release, bytes };
}
export type PublicReleaseReader = {
  transitionTimes(): Promise<string[]>;
  get(kind: ArtifactKind, id: string): Promise<Record<string, Json> | null>;
  list(kind: ArtifactKind, offset?: number, limit?: number): Promise<{ items: { id: string; summary: Record<string, Json> }[]; total: number; nextOffset: number | null }>;
};
export async function openPublicRelease(release: DataReleaseRef, get: ArtifactGet, context: ReleaseContext, now: Date): Promise<PublicReleaseReader> {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.toISOString().slice(0, 10) !== context.authority.day) fail('RELEASE-TIME');
  if (!hash(release.id) || release.schema !== 1 || context.dataSchema !== 1) fail('RELEASE-IDENTITY');
  const bytes = await get(`objects/${release.id}.json`);
  if (!bytes) fail('RELEASE-MISSING');
  if (!(bytes instanceof Uint8Array) || bytes.length > 16 * 1024 || sha(bytes) !== release.id) fail('RELEASE-INTEGRITY');
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail('RELEASE-SCHEMA'); }
  const value = descriptor(parsed);
  if (value.inputHash !== release.inputHash || value.sourceCommit !== release.sourceCommit) fail('RELEASE-IDENTITY');
  if (value.appFingerprint !== context.appFingerprint) fail('RELEASE-APP');
  if (value.format === 'temporal') return openPublicTemporalArtifacts(value.manifest, get,
    { inputHash: value.inputHash, evaluatedAt: value.evaluatedAt }, now);
  if (value.evaluatedAt.slice(0, 10) !== context.authority.day || Date.parse(value.evaluatedAt) > now.getTime()) fail('RELEASE-TIME');
  return { ...await openArtifacts(value.manifest, get, { inputHash: value.inputHash, evaluationDay: context.authority.day }), transitionTimes: async () => [] };
}

/** Reject absent, malformed or partial-start authority schedules. Completeness comes from
 * projectPublicTemporalRows over exact current Git inputs, not a stored release's own dates. */
export function assertPublicProjections(projections: readonly PublicTemporalProjection[], now: Date): void {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('RELEASE-TIME');
  if (!Array.isArray(projections) || !projections.length || projections[0]?.at !== now.toISOString()) fail('RELEASE-SCHEDULE');
  let previous = '';
  for (const projection of projections) {
    if (!record(projection) || !exact(projection, ['at', 'rows']) || !validAt(projection.at) || projection.at <= previous || !Array.isArray(projection.rows))
      fail('RELEASE-SCHEDULE');
    previous = projection.at;
    const ids = new Set<string>();
    for (const row of projection.rows) {
      if (!record(row) || !exact(row, ['kind', 'id', 'summary', 'detail']) || !['company', 'job', 'reading'].includes(String(row.kind))
        || typeof row.id !== 'string' || !row.id || !record(row.summary) || !record(row.detail)) fail('RELEASE-SCHEDULE');
      const id = `${row.kind}:${row.id}`;
      if (ids.has(id)) fail('RELEASE-DUPLICATE');
      ids.add(id);
    }
    artifactJson(projection.rows);
  }
}
function projectionAt(projections: readonly PublicTemporalProjection[], at: string): readonly ArtifactRow[] {
  let selected = projections[0];
  for (const projection of projections) { if (projection.at > at) break; selected = projection; }
  return selected.rows;
}
/** Observation clocks may advance without changing any future public interval. */
export function samePublicProjectionFuture(a: readonly PublicTemporalProjection[], b: readonly PublicTemporalProjection[]): boolean {
  if (!a.length || !b.length) return false;
  const from = a[0].at > b[0].at ? a[0].at : b[0].at;
  const union = new Set([from, ...a.map(p => p.at), ...b.map(p => p.at)]);
  return [...union].filter(at => at >= from).every(at => artifactJson(projectionAt(a, at)) === artifactJson(projectionAt(b, at)));
}

async function compareRows(reader: PublicReleaseReader, latestRows: readonly ArtifactRow[], stage: 'candidate' | 'recovery') {
  for (const kind of ['company', 'job', 'reading'] as const) {
    const expected = latestRows.filter(row => row.kind === kind), index = new Map(expected.map(row => [row.id, row]));
    let offset = 0, seen = 0;
    do {
      const page = await reader.list(kind, offset, 100);
      if (stage === 'candidate' && page.total !== expected.length) fail('RELEASE-PARITY');
      for (const row of page.items) {
        const current = index.get(row.id);
        if (!current || artifactJson(current.summary) !== artifactJson(row.summary) ||
          artifactJson(current.detail) !== artifactJson(await reader.get(kind, row.id))) fail('RELEASE-PARITY');
        seen++;
      }
      if (page.nextOffset === null) {
        if (seen !== page.total) fail('RELEASE-PARITY');
        break;
      }
      if (page.nextOffset <= offset) fail('RELEASE-PARITY');
      offset = page.nextOffset;
    } while (true);
  }
}

/**
 * Verify every future interval in the union of stored and current-authority transitions.
 * Recovery is conservative: each old row must still match; newly added rows may be absent.
 * The adapter must derive the complete projections with projectPublicTemporalRows from
 * authenticated current-main inputs. The terminal interval is unbounded, never a horizon.
 */
export async function verifyPublicRelease(release: DataReleaseRef, get: ArtifactGet, context: ReleaseContext,
  projections: readonly PublicTemporalProjection[], stage: 'candidate' | 'recovery', now: Date): Promise<ReleaseEvidence> {
  if (stage !== 'candidate' && stage !== 'recovery') fail('RELEASE-STAGE');
  assertPublicProjections(projections, now);
  if (stage === 'candidate' && (release.sourceCommit !== context.authority.commit || release.inputHash !== context.authority.inputHash)) fail('RELEASE-AUTHORITY');
  const reader = await openPublicRelease(release, get, context, now);
  const union = [...new Set([now.toISOString(), ...projections.map(p => p.at), ...await reader.transitionTimes()])].sort();
  for (const at of union) {
    // The future clock is used only for evaluation; returned evidence remains bound to
    // the real current authority/day. No future publication approval is fabricated.
    const futureContext = { ...context, authority: { ...context.authority, day: at.slice(0, 10) } };
    const selected = at === now.toISOString() ? reader : await openPublicRelease(release, get, futureContext, new Date(at));
    await compareRows(selected, projectionAt(projections, at), stage);
  }
  return { stage, release: structuredClone(release), context: structuredClone(context), verdict: 'allow' };
}
