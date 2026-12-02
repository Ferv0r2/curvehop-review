import { createHash } from "node:crypto";
import { COMPANY_ICON_MAX_BYTES, FRAMER_ICON_MAX_DIMENSION, ICON_FILE_CONTENT_TYPES, validCompanyIcon, wordpressIcon, framerIcon, type CompanyIcon } from "./company-icon";
import { ICO_FETCH_MAX_BYTES, extractIcon, validateStoredIco } from "./company-icon-ico";
import { PoliteClient, safeUrl, type Receipt } from "./discovery/http";
import { walkHtml } from "./discovery/html";
import { isSharedHost } from "./discovery/homepage-sources";

export type CompanyIconInput = { homepageUrl: string; homepageHtml: string; discoveryReceiptHash: string; deadline?: number };
export type CompanyIconProof = { selectionVersion?: 2 | 3 | 4; icon: CompanyIcon; requestUrl: string; finalUrl: string; receipts: Receipt[]; bodyBase64: string };
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
import { validatePng } from "./company-icon-png";
export { validatePng };
const ICO_TYPES = ["image/x-icon", "image/vnd.microsoft.icon", "image/ico"];
/**
 * Only explicit icon links: same host or a versioned, tightly constrained CDN image URL.
 * v4 adds declared .ico files (after PNG), keeps every request on the homepage's exact origin, drops formats
 * that can never be collected, and falls back to `<origin>/favicon.ico` when the page declares nothing usable.
 */
export function iconCandidates(html: string, homepageUrl: string, selectionVersion: 1 | 2 | 3 | 4 = 1): string[] {
  const home = safeUrl(homepageUrl);
  if (!home || isSharedHost(home.hostname) || html.length > 3 * 1024 * 1024) return [];
  const decode = (value: string) => value.replace(/&amp;/gi, "&").replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, dec) => {
    const point = parseInt(hex ?? dec, hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
  });
  let base = home.href, hasBase = false;
  walkHtml(html, { open: ({ name, attrs }) => {
    if (name === "base" && attrs.href && !hasBase) {
      hasBase = true;
      base = safeUrl(decode(attrs.href), home.href)?.href ?? "";
    }
  } });
  // Keep v1 document order for archived proofs. v2 ranks hints only; bytes still prove PNG.
  const buckets: string[][] = [[], [], []];
  const v4 = selectionVersion === 4;
  const seen = new Set<string>();
  walkHtml(html, { open: ({ name, attrs }) => {
    if (name !== "link" || !attrs.rel?.toLowerCase().split(/\s+/).some(rel => ["icon", "apple-touch-icon", "apple-touch-icon-precomposed"].includes(rel))) return;
    const href = attrs.href ? decode(attrs.href) : "";
    const url = href ? safeUrl(href, base) : null;
    if (!url || !((v4 ? url.origin === home.origin : url.hostname === home.hostname) || wordpressIcon(url, home) || (selectionVersion >= 3 && framerIcon(url, home))) || seen.has(url.href)) return;
    seen.add(url.href);
    const mime = attrs.type?.trim().toLowerCase();
    const png = mime === "image/png" || /\.png$/i.test(url.pathname);
    const ico = ICO_TYPES.includes(mime ?? "") || /\.ico$/i.test(url.pathname);
    if (v4 && !png && ico) { if (buckets[2].length < 3) buckets[2].push(url.href); return; }
    const unsupported = (!!mime && mime !== "image/png") || /\.(?:svg|ico|jpe?g|webp|gif|avif)$/i.test(url.pathname);
    if (v4 && unsupported && !png) return;
    const rank = selectionVersion === 1 ? 0 : png ? 0 : unsupported ? 2 : 1;
    // Only the first three per rank can enter the bounded final selection.
    if (buckets[rank].length < 3) buckets[rank].push(url.href);
  } });
  const found = buckets.flat().slice(0, 3);
  return v4 && !found.length ? [new URL("/favicon.ico", home.origin).href] : found;
}

const sameIcon = (extracted: ReturnType<typeof extractIcon>, icon: CompanyIcon) =>
  extracted.mime === icon.mime && extracted.bytes.toString("base64") === icon.base64 && extracted.width === icon.width && extracted.height === icon.height;

export function verifyCompanyIcon(value: unknown): value is CompanyIcon {
  try {
    if (!validCompanyIcon(value)) return false;
    const bytes = Buffer.from(value.base64, "base64"), size = value.mime === "image/x-icon" ? validateStoredIco(bytes)
      : validatePng(bytes, framerIcon(new URL(value.sourceUrl), new URL(value.homepageUrl)) ? FRAMER_ICON_MAX_DIMENSION : 256);
    return bytes.toString("base64") === value.base64 && digest(bytes) === value.sha256 && size.width === value.width && size.height === value.height;
  } catch { return false; }
}

/** Whether the icon route serves this icon for `source`: the onboarding receipt, the icon's own receipt and the request agree, and the bytes verify. */
export function servableCompanyIcon(icon: unknown, receiptHash: string | undefined, source: string | null | undefined): icon is CompanyIcon {
  return !!source && receiptHash === source && verifyCompanyIcon(icon) && icon.discoveryReceiptHash === source;
}

/** Only local, validated bytes are served; provenance mismatch never falls back to a URL fetch. */
export function companyIconResponse(icon: unknown, receiptHash: string | undefined, source: string | null): Response {
  if (!servableCompanyIcon(icon, receiptHash, source))
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const bytes = Buffer.from(icon.base64, "base64");
  return new Response(new Uint8Array(bytes), { headers: {
    "Content-Type": icon.mime, "Content-Length": String(bytes.length),
    "Cache-Control": "public, max-age=300, must-revalidate", "X-Content-Type-Options": "nosniff", ETag: `"${icon.sha256}"`,
  } });
}

/** Pure replay of selection, constrained redirects and the exact collected bytes. */
export function verifyCollectedCompanyIcon(input: CompanyIconInput, proof: unknown): proof is CompanyIconProof {
  try {
    if (!proof || typeof proof !== "object") return false;
    const p = proof as CompanyIconProof, home = safeUrl(input.homepageUrl);
    if (p.selectionVersion !== undefined && ![2, 3, 4].includes(p.selectionVersion)) return false;
    const v4 = p.selectionVersion === 4;
    if (!home || !verifyCompanyIcon(p.icon) || p.icon.homepageUrl !== home.href || p.icon.discoveryReceiptHash !== input.discoveryReceiptHash
      || p.icon.sourceUrl !== p.finalUrl || typeof p.bodyBase64 !== "string" || !iconCandidates(input.homepageHtml, home.href, p.selectionVersion ?? 1).includes(p.requestUrl)
      || !Array.isArray(p.receipts) || !p.receipts.length || p.receipts.length > 40) return false;
    const request = safeUrl(p.requestUrl)!;
    const cdn = wordpressIcon(request, home) || framerIcon(request, home);
    // Through v3 the body is the icon itself. From v4 it is the fetched file and the icon is recomputed from it.
    const fetched = Buffer.from(p.bodyBase64, "base64");
    if (v4 ? fetched.toString("base64") !== p.bodyBase64 || !fetched.length || fetched.length > ICO_FETCH_MAX_BYTES || !sameIcon(extractIcon(fetched, framerIcon(request, home) ? FRAMER_ICON_MAX_DIMENSION : 256), p.icon)
      : p.bodyBase64 !== p.icon.base64) return false;
    for (const receipt of p.receipts) {
      const url = safeUrl(receipt.url);
      if (!url || receipt.error || receipt.truncated) return false;
      if (cdn ? url.origin !== request.origin : v4 ? url.origin !== home.origin : url.hostname !== home.hostname) return false;
      if (cdn && receipt.robots?.state !== "robots-file" && !(wordpressIcon(url, home) || framerIcon(url, home))) return false;
    }
    const hops = p.receipts.filter(r => r.robots?.state !== "robots-file");
    if (cdn && (hops.length !== 1 || p.receipts.filter(r => r.robots?.state === "robots-file").length !== 1
      || p.receipts.find(r => r.robots?.state === "robots-file")?.url !== request.origin + "/robots.txt")) return false;
    if (!hops.length || hops.length > 6 || hops[0].url !== p.requestUrl || hops.at(-1)!.url !== p.finalUrl) return false;
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i];
      const iconRobots403 = (p.selectionVersion === 3 || v4) && framerIcon(request, home) && hop.robots?.state === "unavailable-icon-robots";
      if (!iconRobots403 && !["allowed", "no-rules"].includes(hop.robots?.state ?? "")) return false;
      const robots = hop.robots!, robot = p.receipts.find(r => r.robots?.state === "robots-file" && r.url === robots.robotsUrl && r.sha256 === robots.sha256 && r.fetchedAt === robots.checkedAt);
      if (!robot || (iconRobots403 ? robot.status !== 403 || robot.url !== "https://framerusercontent.com/robots.txt" || robot.sha256 !== null || robot.bytes !== 0 : robots.state === "allowed" ? !(robot.status! >= 200 && robot.status! < 300) : !(robot.status! >= 400 && robot.status! < 500 && ![401,403,429].includes(robot.status!)))) return false;
      if (i < hops.length - 1 && (!(hop.status! >= 300 && hop.status! < 400) || !hop.location || safeUrl(hop.location, hop.url)?.href !== hops[i + 1].url)) return false;
    }
    const last = hops.at(-1)!, type = last.contentType?.split(";")[0].trim().toLowerCase() ?? "";
    return last.status === 200 && !last.location && (v4 && !cdn ? ICON_FILE_CONTENT_TYPES.includes(type) : type === "image/png")
      && last.sha256 === digest(fetched) && last.bytes === fetched.length;
  } catch { return false; }
}

export async function collectCompanyIcon(input: CompanyIconInput, client = new PoliteClient({ timeoutMs: 5_000 })): Promise<CompanyIconProof> {
  const home = safeUrl(input.homepageUrl), candidates = iconCandidates(input.homepageHtml, input.homepageUrl, 4);
  if (!home || !/^[a-f0-9]{64}$/.test(input.discoveryReceiptHash) || !candidates.length) throw new Error("ICON_NOT_FOUND");
  let rateLimited = false;
  for (const requestUrl of candidates) {
    if (input.deadline !== undefined && Date.now() >= input.deadline) throw new Error("ICON_NETWORK");
    const request = safeUrl(requestUrl)!;
    const cdn = wordpressIcon(request, home) || framerIcon(request, home);
    const fetch = cdn
      ? { binary: "image/png" as const, accept: "image/png", maxBytes: COMPANY_ICON_MAX_BYTES, allowedOrigin: request.origin, noRedirects: true, ...(framerIcon(request, home) ? { framerIconHomepage: home.href } : {}) }
      : { binary: ICON_FILE_CONTENT_TYPES, accept: "image/png,image/x-icon,image/vnd.microsoft.icon;q=0.9", maxBytes: ICO_FETCH_MAX_BYTES, allowedOrigin: home.origin };
    const page = await client.get(requestUrl, { robots: true, timeoutMs: 5_000, allowedHost: request.hostname, deadline: input.deadline, ...fetch });
    if (page.outcome === "rate-limited") rateLimited = true;
    if (page.outcome !== "ok" || page.status !== 200 || !page.body || page.receipts.some(r => r.truncated)) continue;
    try {
      const icon = extractIcon(page.body, framerIcon(request, home) ? FRAMER_ICON_MAX_DIMENSION : 256);
      const stored: CompanyIcon = { version: 1, mime: icon.mime, base64: icon.bytes.toString("base64"), sha256: digest(icon.bytes), width: icon.width, height: icon.height, sourceUrl: page.finalUrl, homepageUrl: home.href, discoveryReceiptHash: input.discoveryReceiptHash };
      const proof = { selectionVersion: 4 as const, icon: stored, requestUrl, finalUrl: page.finalUrl, receipts: page.receipts, bodyBase64: page.body.toString("base64") };
      if (verifyCollectedCompanyIcon(input, proof)) return proof;
    } catch { /* Try at most the remaining explicit candidates. */ }
  }
  // Only a rate limit is worth a short retry. An unreachable or icon-less host would otherwise starve the slot's attempts.
  throw new Error(rateLimited ? "ICON_NETWORK" : "ICON_UNSUPPORTED");
}
