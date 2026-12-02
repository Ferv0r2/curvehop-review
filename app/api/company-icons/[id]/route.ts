import { readPublicReadingRequest, publicArtifactMode } from '@/lib/public-runtime';
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params, token = new URL(request.url).searchParams.get('source');
  let icon;
  try { icon = await (await readPublicReadingRequest()).getCompanyIcon(id); }
  catch {
    // Preserve the bundled missing-image contract; a corrupt artifact is unavailable.
    return new Response(null, { status: publicArtifactMode() ? 503 : 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!icon || icon.token !== token) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const bytes = Buffer.from(icon.base64, 'base64');
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': icon.mime, 'Content-Length': String(bytes.length),
    'Cache-Control': 'public, max-age=300, must-revalidate', 'X-Content-Type-Options': 'nosniff', ETag: `"${icon.sha256}"` } });
}
