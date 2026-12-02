import { ArtifactError, ARTIFACT_MAX_BYTES, type ArtifactRef, type ArtifactRow } from './public-artifacts';

/** The source release and exact compilation clock, not the later request's day. */
export type PublicTemporalProjection = { at: string; rows: readonly ArtifactRow[] };
export type PublicTemporalContext = { inputHash: string; evaluatedAt: string };
export function fail(code: string, message: string): never { throw new ArtifactError(`TEMPORAL-${code}`, message); }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  record(value) && Object.keys(value).sort().join(',') === keys.sort().join(',');
export const timestamp = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export function variantSummary(value: unknown): value is { manifest: ArtifactRef } {
  if (!exact(value, ['manifest']) || !exact(value.manifest, ['key', 'hash', 'bytes'])) return false;
  const ref = value.manifest;
  return typeof ref.hash === 'string' && /^[a-f0-9]{64}$/.test(ref.hash) && ref.key === `objects/${ref.hash}.json`
    && Number.isSafeInteger(ref.bytes) && (ref.bytes as number) > 0 && (ref.bytes as number) <= ARTIFACT_MAX_BYTES;
}
export function assertContext(value: PublicTemporalContext) {
  if (!exact(value, ['inputHash', 'evaluatedAt']) || typeof value.inputHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.inputHash)
    || !timestamp(value.evaluatedAt)) fail('CONTEXT', 'Expected a source hash and canonical compilation timestamp');
}
export const artifactContext = (context: PublicTemporalContext, at = context.evaluatedAt) => ({ inputHash: context.inputHash, evaluationDay: at.slice(0, 10) });
