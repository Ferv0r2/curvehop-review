import type { FacetAssessment } from './question-assessment';

/**
 * The postings a question block links: only current postings one of the question's facets bound as its
 * evidence (scope.jobId) while that binding still holds; a voided facet is not_assessed. A question with
 * none links no posting: the company's whole job list stays in its page's '서울·판교 채용 공고' section.
 */
export function questionBoundJobs<T extends {id:string}>(question:{facets:Pick<FacetAssessment,'status'|'scope'>[]},jobs:readonly T[]):T[] {
  const bound=new Set(question.facets.flatMap(f=>f.scope.jobId&&f.status!=='not_assessed'?[f.scope.jobId]:[]));
  return jobs.filter(job=>bound.has(job.id));
}
