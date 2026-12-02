import { jobAvailabilityForSources } from "./job-availability";
import { hiringSourceStates } from './research';
import { queryPreparedJobs, type SearchParams } from './jobs';
import type { PublicCatalog, PublicJobCatalog } from './public-runtime-reader';
import type { Identity } from './companies';
import type { PublicCompanySummary } from './public-page-model';
import type { SizeBand } from './company-size-bands';
import { latestArrivals } from './new-arrivals';

export const publicRoster = (companies: readonly Pick<PublicCompanySummary, "id" | "name" | "legalName" | "brand" | "color" | "sourceKeys" | "careerUrl" | "homepage" | "aliases" | "products">[]): Identity[] => companies.map(c => ({
  id: c.id, name: c.name, legalName: c.legalName, brand: c.brand, color: c.color, sourceKeys: c.sourceKeys,
  careerUrl: c.careerUrl, ...(c.homepage ? { homepage: c.homepage } : {}), aliases: c.aliases, products: c.products,
}));
export function queryPublicJobs(catalog: PublicJobCatalog, params: SearchParams, jobs = catalog.jobs.filter(job => job.listed)) {
  const sizes = new Map<string, SizeBand>(catalog.companies.flatMap(c => c.size ? [[c.id, c.size]] : []));
  return { ...queryPreparedJobs(jobs, params, sizes, publicRoster(catalog.companies), job => job.roles,
    (job, pattern) => job.products.some(product => pattern.test(product))), sources: catalog.sources };
}
export function publicArrivals(catalog: PublicJobCatalog, now: Date) {
  const companies = catalog.companies.filter(c => c.listed), jobs = catalog.jobs.filter(j => j.listed);
  const companyDay = latestArrivals({ jobFirstSeen: [], companyAddedOn: companies.map(c => c.addedOn) }, now);
  const jobDay = latestArrivals({ jobFirstSeen: jobs.map(j => j.firstSeenAt), companyAddedOn: [] }, now);
  if (!companyDay && !jobDay) return null;
  return { companies: companyDay ? { day: companyDay.day, today: companyDay.today, count: companyDay.companies,
    logos: companies.filter(c => c.addedOn === companyDay.day).slice(0, 3).map(c => ({ companyId: c.id, name: c.name, color: c.color })) } : undefined,
    jobs: jobDay ? { day: jobDay.day, today: jobDay.today, count: jobDay.jobs } : undefined };
}

export type PublicHiring = Omit<import('./research').Hiring, 'jobs'> & { jobs: import('./public-page-model').PublicJobSummary[] };
export function publicHiring(catalog: PublicCatalog, company: PublicCompanySummary, now: Date): PublicHiring {
  if (!company.hiringAvailable) return { status: 'unavailable', jobs: [], sources: [], currentCount: null };
  const state = hiringSourceStates(company.sourceKeys, catalog.sources, now);
  const availability = jobAvailabilityForSources(catalog.sources, now);
  const jobs = catalog.jobs.filter(job => job.companyId === company.id && availability(job) === "current");
  return { ...state, jobs, currentCount: state.status === 'ok' ? jobs.length : null };
}
