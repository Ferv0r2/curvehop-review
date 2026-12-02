import { createHash } from 'node:crypto';
import type { ContentChange } from './reading-changes';

type ReadingFingerprint = { id: string; contentHash: string };

/** Hash the same public fields before and after artifact serialization.
 * Explicit field order preserves existing v2 fingerprints while ignoring JSON
 * transport key order. Callers provide ID-sorted current and shelf-ordered recent. */
export function readingDeliveryFingerprint(current: readonly ReadingFingerprint[], recent: readonly (ReadingFingerprint & { change: ContentChange })[]): string {
  const value = { version: 2,
    current: current.map(({ id, contentHash }) => ({ id, contentHash })),
    recent: recent.map(({ id, contentHash, change }) => ({ id, contentHash,
      change: { version: change.version, kind: change.kind, recordedAt: change.recordedAt, contentHash: change.contentHash } })),
  };
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
