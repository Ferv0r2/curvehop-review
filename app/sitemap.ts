import type { MetadataRoute } from "next";
import { searchIsPublic } from "@/lib/search-indexing";
import { readPublicRequest } from "@/lib/public-runtime";
import { siteUrl } from "@/lib/share-metadata";

// Re-read published revisions, without cookies or a separately maintained URL list.
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!searchIsPublic()) return [];
  {
    const { companies, readings, jobs } = await (await readPublicRequest()).catalog();
    const paths = ["/about", "/discover", "/companies", "/jobs",
      ...companies.filter(c => c.listed).map(c => `/companies/${encodeURIComponent(c.id)}`),
      ...readings.filter(r => r.listed).map(r => `/read/${encodeURIComponent(r.id)}`),
      ...jobs.filter(j => j.listed).map(j => `/jobs/${encodeURIComponent(j.id)}`)];
    return [...new Set(paths)].map(path => ({ url: `${siteUrl}${path}` }));
  }
}
