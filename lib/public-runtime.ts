import 'server-only';
import { cache } from 'react';
import type { PublicRequest, PublicReadingRequest } from './public-runtime-reader';
import { readBundledAbout, readBundledPublicRequest, readBundledReadingRequest } from './public-runtime-bundled';
import { REVIEW_NOW } from './review-clock';

// Review edition: every request reads the bundled synthetic data at the snapshot's own date.
// The production release reader, its storage binding and the request pin header are not
// part of this edition.
export const publicArtifactMode = (): boolean => false;
const requestNow = cache(() => new Date(REVIEW_NOW));
/** One clock shared by metadata, layout and RSC. Cookies stay outside this cache. */
export const readPublicRequest = cache((): Promise<PublicRequest> => readBundledPublicRequest(requestNow()));

export const readPublicReadingRequest = cache((): Promise<PublicReadingRequest> => readBundledReadingRequest(requestNow()));

export const readPublicAbout = cache(async () => {
  try {
    const request = await readPublicRequest();
    return { ...(await request.about()), available: true, now: request.now };
  } catch {
    return readBundledAbout(requestNow());
  }
});
