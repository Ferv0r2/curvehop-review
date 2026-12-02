import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';

// Refreshes the exact copies from a private Curvehop checkout.
//   node scripts/import-source.mjs <checkout>                  report only
//   node scripts/import-source.mjs <checkout> --write          copy exact files, rewrite the manifest
//   node scripts/import-source.mjs <checkout> --merge          3-way merge upstream changes into stale code adapters
//   node scripts/import-source.mjs <checkout> --write --accept-adapters
//                                                             also record that every adapter was re-adapted
// --merge needs the recorded sourceCommit in the checkout's history. Data and prose adapters
// are never merged: they would pull real records or private notes into this edition.
// The export is the import closure of the app routes, components, proxy.ts, tests, static
// assets, root config files and every adapter or generated file. Imports are followed through
// the review copy of adapter and generated files, so an adapter that drops an import also
// drops that file from the export.
// A file that exists here but not in the manifest is classified on --write: same bytes as
// the source is exact, different bytes is a new adapter, absent from the source is generated.
// Exact files that were deleted upstream or are no longer reached are removed on --write.

const ROOTS = ['app', 'components', 'proxy.ts'];
// Routes that only make sense on the production deployment.
const EXCLUDE = new Set(['app/api/release/route.ts', 'app/api/data-release/route.ts']);
// A new file is never copied silently when its path, imports or environment variables point at
// production-only code, or its text holds a live analytics, ad or webhook identifier.
// Data and test fixtures are never exact: this edition only ships synthetic records.
const PRODUCTION = /cloudflare|wrangler|opennext|(^|[^a-z])r2([^a-z]|$)|langfuse|mini-?pc|worker|PUBLICATION_MODE|PUBLIC_ARTIFACTS|APP_FINGERPRINT|WEBHOOK|TOKEN|SECRET|_KEY\b/i;
const LIVE_ID = /\bG-[A-Z0-9]{8,}\b|ca-pub-\d|hooks\.slack\.com|discord(app)?\.com\/api\/webhooks/;
const EXT = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '/index.ts', '/index.tsx'];
const sha = buf => createHash('sha256').update(buf).digest('hex');

const [source, ...flags] = process.argv.slice(2);
if (!source || !existsSync(join(source, 'package.json'))) { console.error('usage: import-source.mjs <private checkout> [--merge] [--write] [--accept-adapters]'); process.exit(2); }
const write = flags.includes('--write'), accept = flags.includes('--accept-adapters'), merge = flags.includes('--merge');
const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'SOURCE_MANIFEST.json'), 'utf8'));
const entries = new Map(manifest.files.map(f => [f.path, f]));
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(p => p && p !== 'SOURCE_MANIFEST.json' && existsSync(join(root, p)));
const isFile = p => existsSync(p) && statSync(p).isFile();
// Review copies win for adapter, generated and not-yet-classified files.
const local = new Set(tracked.filter(p => entries.get(p)?.kind !== 'exact'));
const at = p => join(local.has(p) ? root : source, p);
const walk = d => readdirSync(join(source, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);

function resolveSpec(from, spec) {
  if (/^(node:|data:|https?:|#|\/\/)/.test(spec)) return null;
  const base = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? join(dirname(from), spec) : spec.startsWith('/') ? `public${spec}` : null;
  if (base === null) return null;
  for (const e of EXT) if (isFile(at(base + e))) return base + e;
  return null;
}
const reached = new Set(), signals = new Map();
const anchored = p => !p.includes('/') || /^(tests|public)\//.test(p);
const queue = [...ROOTS.flatMap(r => statSync(join(source, r)).isDirectory() ? walk(r) : [r]), ...tracked.filter(p => local.has(p) || anchored(p))];
while (queue.length) {
  const file = queue.pop();
  if (reached.has(file) || EXCLUDE.has(file) || !isFile(at(file))) continue;
  reached.add(file);
  if (!/\.(tsx?|m?js|cjs|css)$/.test(file)) continue;
  const text = readFileSync(at(file), 'utf8');
  const specs = [...text.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]|url\(\s*['"]?([^'")]+)/g)].map(m => m.slice(1).find(Boolean));
  // Plain path strings such as "data/jobs.json" or "/brand/mark.svg".
  for (const [, p] of text.matchAll(/['"`]((?:\.{0,2}\/)?[\w@.\-/[\]]+\.(?:json|svg|png|ico|woff2|txt|cjs|mjs))['"`]/g)) specs.push(p.startsWith('/') || p.startsWith('.') ? p : `@/${p}`);
  signals.set(file, [...specs, ...text.matchAll(/process\.env\.(\w+)/g)].map(s => typeof s === 'string' ? s : s[1]).join(' ') + (LIVE_ID.test(text) ? ' TOKEN' : ''));
  for (const spec of specs) { const hit = resolveSpec(file, spec); if (hit) queue.push(hit); }
}

const report = { newExact: [], blocked: [], deleted: [], unreached: [], staleAdapters: [], newAdapters: [], newGenerated: [] };
const next = [];
for (const path of [...new Set([...reached, ...tracked])].sort()) {
  const old = entries.get(path), inSource = isFile(join(source, path));
  if (old?.kind === 'exact' || (!old && !local.has(path))) {
    if (!inSource) { report.deleted.push(path); continue; }
    if (!reached.has(path)) { report.unreached.push(path); continue; }
    if (!old && (/^(data|tests\/fixtures)\//.test(path) || PRODUCTION.test(`${path} ${signals.get(path) ?? ''}`))) { report.blocked.push(path); continue; }
    if (!old) report.newExact.push(path);
    next.push({ path, kind: 'exact', from: join(source, path) });
  } else if (old) {
    if (old.kind === 'adapter' && (!inSource || sha(readFileSync(join(source, path))) !== old.sourceSha256)) report.staleAdapters.push(path);
    next.push({ path, kind: old.kind, sourceSha256: old.kind === 'adapter' ? (accept && inSource ? sha(readFileSync(join(source, path))) : old.sourceSha256) : undefined });
  } else {
    const kind = !inSource ? 'generated' : sha(readFileSync(join(source, path))) !== sha(readFileSync(join(root, path))) ? 'adapter' : 'exact';
    report[kind === 'generated' ? 'newGenerated' : kind === 'adapter' ? 'newAdapters' : 'newExact'].push(path);
    next.push({ path, kind, sourceSha256: kind === 'adapter' ? sha(readFileSync(join(source, path))) : undefined });
  }
}
if (merge) for (const path of report.staleAdapters.filter(p => /\.(tsx?|m?js|cjs|css)$/.test(p) && isFile(join(source, p)))) {
  const base = join(root, `.import-base-${process.pid}`);
  writeFileSync(base, execFileSync('git', ['show', `${manifest.sourceCommit}:${path}`], { cwd: resolve(source) }));
  try { execFileSync('git', ['merge-file', '-L', 'review', '-L', 'base', '-L', 'source', join(root, path), base, join(source, path)]); console.log(`merged ${path}`); }
  catch { console.log(`CONFLICT ${path}`); }
  finally { rmSync(base); }
}
for (const [key, list] of Object.entries(report)) if (list.length) console.log(`${key} (${list.length})\n${list.map(p => `  ${p}`).join('\n')}`);
const counts = Object.fromEntries(['exact', 'adapter', 'generated'].map(k => [k, next.filter(f => f.kind === k).length]));
console.log(counts);
if (report.blocked.length) { console.error('Blocked: cut these imports in an adapter or add the route to EXCLUDE, then rerun.'); process.exitCode = 1; }
if (!write || report.blocked.length) process.exit();

for (const path of [...report.deleted, ...report.unreached]) rmSync(join(root, path));
const files = next.map(({ path, kind, from, sourceSha256 }) => {
  if (from) { mkdirSync(dirname(join(root, path)), { recursive: true }); copyFileSync(from, join(root, path)); }
  const exportSha256 = sha(readFileSync(join(root, path)));
  return kind === 'generated' ? { path, kind, exportSha256 } : { path, kind, sourceSha256: kind === 'exact' ? exportSha256 : sourceSha256, exportSha256 };
});
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: resolve(source), encoding: 'utf8' }).trim();
writeFileSync(join(root, 'SOURCE_MANIFEST.json'), `${JSON.stringify({ ...manifest, sourceCommit, files }, null, 2)}\n`);
if (report.staleAdapters.length && !accept) console.log('Re-adapt the stale adapters, then rerun with --write --accept-adapters.');
