import { extractJobLinks, htmlToText, postingFields } from "./greenhouse";
import { safeJobLinks } from "./job-links";
import type { Job } from "./jobs";
import type { Source } from "./sources";

const BOARD = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ID = /^[a-zA-Z0-9-]{1,100}$/;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const invalid = (field: string): never => { throw new Error(`Ashby ${field} 형식이 잘못되었습니다.`); };

export function ashbyApiUrl(board: string) {
  if (!BOARD.test(board)) invalid("보드 식별자");
  return `https://api.ashbyhq.com/posting-api/job-board/${board}`;
}

/** Case-sensitive board identity. Uppercase boards require a future registry format. */
export function isAshbyBoardUrl(raw: string, board: string): boolean {
  if (!BOARD.test(board) || raw.length > 2048) return false;
  try {
    const url = new URL(raw);
    return url.origin === "https://jobs.ashbyhq.com" && !url.username && !url.password && !url.port && !url.search && !url.hash
      && raw === url.href && new RegExp(`^/${board}(?:/|/[a-zA-Z0-9-]{1,100}(?:/application)?)?$`).test(url.pathname);
  } catch { return false; }
}

export type AshbyPosting = {
  id: string; title: string; url: string; description: string;
  links: { text: string; url: string }[];
  locationLabel: string; workplaceType?: Job["workplaceType"];
  publishedAt: string | null;
};

const optionalText = (value: unknown, field: string, max = 2000): string => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) return invalid(field);
  return value.trim();
};
function addressText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (!record(value)) return invalid("주소");
  return ["addressLocality", "addressRegion", "addressCountry"].map(key => optionalText(value[key], key)).filter(Boolean).join(", ");
}

/** One parser for counting, collecting and archived proof replay. A bad listed row fails the entire board. */
export function parseAshbyPostings(body: unknown, board: string): AshbyPosting[] {
  ashbyApiUrl(board);
  if (!record(body) || body.apiVersion !== "1" || !Array.isArray(body.jobs) || body.jobs.length > 10000) return invalid("공고 목록");
  const seen = new Set<string>();
  const postings: AshbyPosting[] = [];
  for (const raw of body.jobs) {
    if (!record(raw) || typeof raw.isListed !== "boolean") return invalid("공개 여부");
    if (!raw.isListed) continue; // Direct-link-only postings are never public list or identity evidence.
    const url = optionalText(raw.jobUrl, "공고 URL", 2048);
    if (!isAshbyBoardUrl(url, board)) return invalid("공고 URL");
    const id = new URL(url).pathname.slice(board.length + 2);
    if (!ID.test(id)) return invalid("공고 ID");
    if (seen.has(id)) return invalid("중복 공고 ID");
    seen.add(id);
    const title = htmlToText(optionalText(raw.title, "제목", 500));
    if (!title) return invalid("제목");
    if (raw.applyUrl !== undefined && raw.applyUrl !== null && raw.applyUrl !== "") {
      const apply = optionalText(raw.applyUrl, "지원 URL", 2048);
      if (!isAshbyBoardUrl(apply, board) || apply !== `${url}/application`) return invalid("지원 URL");
    }
    const html = optionalText(raw.descriptionHtml, "HTML 본문", 1000000);
    const plain = optionalText(raw.descriptionPlain, "본문", 250000);
    const description = html ? htmlToText(html) : plain;
    if (!description || description.length > 250000) return invalid("본문");
    const links = safeJobLinks(html ? extractJobLinks(html, url) : []);
    if (raw.secondaryLocations !== undefined && !Array.isArray(raw.secondaryLocations)) return invalid("추가 근무지");
    const primaryLocation = [optionalText(raw.location, "근무지")];
    if (raw.address !== undefined && raw.address !== null) {
      if (!record(raw.address)) return invalid("주소");
      primaryLocation.push(addressText(raw.address.postalAddress));
    }
    // A postal address qualifies its workplace; it is not an alternative to it.
    // Eligibility treats semicolons as alternatives, so only separate real sites.
    const locations = [primaryLocation.filter(Boolean).join(", ")];
    if ((raw.secondaryLocations as unknown[] | undefined)?.length && (raw.secondaryLocations as unknown[]).length > 100) return invalid("추가 근무지");
    for (const secondary of (raw.secondaryLocations ?? []) as unknown[]) {
      if (!record(secondary)) return invalid("추가 근무지");
      locations.push([optionalText(secondary.location, "추가 근무지"), addressText(secondary.address)].filter(Boolean).join(", "));
    }
    if (raw.isRemote !== undefined && typeof raw.isRemote !== "boolean") return invalid("원격 근무");
    const workplace = { OnSite: "on-site", Hybrid: "hybrid", Remote: "remote" } as const;
    if (raw.workplaceType !== undefined && (typeof raw.workplaceType !== "string" || !Object.hasOwn(workplace, raw.workplaceType))) return invalid("근무 방식");
    // isRemote also means Hybrid in Ashby. Never turn Hybrid into Remote.
    const workplaceType = raw.workplaceType === undefined ? undefined : workplace[raw.workplaceType as keyof typeof workplace];
    const published = optionalText(raw.publishedAt, "게시 시각", 100);
    if (published && (!/^\d{4}-\d\d-\d\dT/.test(published) || !Number.isFinite(Date.parse(published)))) return invalid("게시 시각");
    postings.push({ id, title, url, description, links, locationLabel: [...new Set(locations.filter(Boolean))].join("; ") || "원문 확인", workplaceType, publishedAt: published ? new Date(published).toISOString() : null });
  }
  return postings;
}

export function normalizeAshby(posting: AshbyPosting, source: Source, fetchedAt: string): Job {
  return {
    id: `ashby-${source.board}-${posting.id}`, source: "ashby", sourceBoard: source.board, sourceJobId: posting.id,
    sourceUrl: posting.url, company: source.company, initial: source.company[0], color: source.color,
    ...postingFields(posting.title, posting.description, posting.locationLabel), links: posting.links,
    workplaceType: posting.workplaceType, experience: null, salary: null, updatedAt: posting.publishedAt, fetchedAt,
  };
}
