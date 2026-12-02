import 'server-only';
import { readPublicRequest } from './public-runtime';
import { queryPublicJobs, publicArrivals } from './public-runtime-browse';
import { readPreferences } from './preference-store';
import { withPreferredRole, withPreferredSize } from './preferences';
import type { SearchParams } from './jobs';
export { parseFilters } from './jobs';

export async function listJobs(params: SearchParams) {
  const [request, preferences] = await Promise.all([readPublicRequest(), readPreferences()]);
  if (request.snapshotFailure === "unreadable") throw new Error("PUBLIC-SNAPSHOT-UNREADABLE");
  return queryPublicJobs(await request.jobCatalog(), withPreferredSize(withPreferredRole(params, preferences), preferences));
}
export async function getJobSources() { return (await (await readPublicRequest()).jobCatalog()).sources; }
export async function getJob(id: string) { return (await readPublicRequest()).getJob(id); }
export async function boardArrivals() {
  const request = await readPublicRequest();
  if (request.snapshotFailure) return null;
  return publicArrivals(await request.jobCatalog(), request.now);
}
