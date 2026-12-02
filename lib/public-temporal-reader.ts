import { artifactJson, openArtifacts, type ArtifactGet, type ArtifactRef } from './public-artifacts';
import { assertContext, artifactContext, exact, fail, timestamp, variantSummary, type PublicTemporalContext } from './public-temporal-contract';

/**
 * Pin one compiled release and select its last effective variant. Request time may
 * advance indefinitely. Binary search reads O(log variants) bounded index pages,
 * then the existing reader loads only the requested company/job/reading details.
 * Variant manifests retain their real evaluation day, so ordinary same-day artifact
 * readers are never weakened or lied to about the day that created the bytes.
 */
export async function openPublicTemporalArtifacts(
  ref: ArtifactRef, get: ArtifactGet, expected: PublicTemporalContext, now: Date,
  options: { maxDetailBytes?: number } = {},
) {
  assertContext(expected);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getTime() < Date.parse(expected.evaluatedAt))
    fail('CLOCK', 'Request must be at or after the compiled release clock');
  const at = now.toISOString();
  if (!timestamp(at)) fail('CLOCK', 'Request clock is outside the supported ISO year range');
  const index = await openArtifacts(ref, get, artifactContext(expected), options);
  const contract = await index.get('company', 'temporal-contract');
  if (!exact(contract, ['schema', 'type', 'context']) || contract.schema !== 1 || contract.type !== 'public-temporal'
    || artifactJson(contract.context) !== artifactJson(expected)) fail('CONTEXT', 'Temporal publication context mismatch');
  const first = await index.list('reading', 0, 1);
  if (!first.total || first.items[0]?.id !== expected.evaluatedAt) fail('SCHEMA', 'Missing initial variant');
  let low = 0, high = first.total - 1, selected = first.items[0];
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const page = mid === 0 ? first : await index.list('reading', mid, 1);
    const candidate = page.items[0];
    if (!candidate || !timestamp(candidate.id)) fail('SCHEMA', 'Invalid effective timestamp');
    if (candidate.id <= at) { selected = candidate; low = mid + 1; }
    else high = mid - 1;
  }
  if (!variantSummary(selected.summary)) fail('SCHEMA', 'Invalid variant reference');
  const reader = await openArtifacts(selected.summary.manifest as ArtifactRef, get, artifactContext(expected, selected.id), options);
  return { ...reader, selectedAt: selected.id,
    /** Verification-only scan of bounded schedule pages, never raw/company detail bodies. */
    async transitionTimes(): Promise<string[]> {
      const times: string[] = [];
      let offset = 0;
      do {
        const page = await index.list('reading', offset, 100);
        if (page.total !== first.total) fail('SCHEMA', 'Schedule count changed');
        for (const entry of page.items) {
          if (!timestamp(entry.id) || (times.length && entry.id <= times[times.length - 1]) || !variantSummary(entry.summary))
            fail('SCHEMA', 'Invalid temporal schedule');
          times.push(entry.id);
        }
        if (page.nextOffset === null) break;
        if (page.nextOffset <= offset) fail('SCHEMA', 'Invalid temporal page');
        offset = page.nextOffset;
      } while (true);
      if (times.length !== first.total || times[0] !== expected.evaluatedAt) fail('SCHEMA', 'Incomplete temporal schedule');
      return times.filter(time => time > at);
    },
  };
}
