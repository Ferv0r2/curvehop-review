import { readPublicRequest } from '@/lib/public-runtime';
import { dataFreshness } from '@/lib/data-freshness';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
export async function GET() {
  try {
    const request = await readPublicRequest(), catalog = await request.jobCatalog();
    if (request.snapshotFailure === "unreadable") throw new Error("PUBLIC-SNAPSHOT-UNREADABLE");
    if (request.snapshotAvailable === false) throw new Error("PUBLIC-SNAPSHOT-MISSING");
    const report = dataFreshness(catalog.sources, catalog.jobs.filter(job => job.listed), request.now);
    return report ? Response.json(report, { headers }) : Response.json({ error: 'no-successful-collection' }, { status: 503, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const code = message === 'PUBLIC-SNAPSHOT-MISSING' ? 'snapshot-missing' : message === 'PUBLIC-RESEARCH-UNAVAILABLE' ? 'research-unavailable' : 'snapshot-unreadable';
    return Response.json({ error: code }, { status: 503, headers });
  }
}
