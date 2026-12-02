import { listJobs } from "@/lib/repository";

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const params = Object.fromEntries(
    [...new Set(search.keys())].map((key) => [key, search.getAll(key)]),
  );
  const result = await listJobs(params);
  // Keep the existing API scope field without returning full parsed job bodies in listings.
  const items = result.items.map(job => ({ ...job, insights: { scope: job.scope } }));
  return Response.json({ ...result, items }, {
    headers: { "Cache-Control": "no-store" },
  });
}
