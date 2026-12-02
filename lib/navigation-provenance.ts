/** Navigation history is not another indexable copy of an article or vacancy. */
export const provenanceParameters = ['from', 'origin', 'readFrom', 'readOrigin'] as const;

export function publicNavigationHref(href: string): string {
  // Never turn external, protocol-relative or backslash URLs into local links.
  if (!href.startsWith('/') || href.startsWith('//') || /[\\\u0000-\u0020]/.test(href)) return href;
  const url = new URL(href, 'https://navigation.invalid');
  if (!/^\/(read|jobs|companies)\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) return href;
  if (!provenanceParameters.some(key => url.searchParams.has(key))) return href;
  for (const key of provenanceParameters) url.searchParams.delete(key);
  return url.pathname + url.search + url.hash;
}

/** RSC keeps the existing per-visit UI context; it still passes the publication gate. */
export function navigationDocumentRedirect(request: Request): string | null {
  if (!['GET', 'HEAD'].includes(request.method) || request.headers.get('rsc') === '1') return null;
  const url = new URL(request.url), href = url.pathname + url.search + url.hash;
  const clean = publicNavigationHref(href);
  return clean === href ? null : new URL(clean, url.origin).href;
}
