import { createHash } from "node:crypto";

/** Offline/shadow format. Integrity is not publication authority. No production reader uses this yet. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ArtifactKind = "company" | "job" | "reading";
export type ArtifactRow = { kind: ArtifactKind; id: string; summary: Record<string, Json>; detail: Record<string, Json> };
export type ArtifactRef = { key: string; hash: string; bytes: number };
export type ArtifactContext = { inputHash: string; evaluationDay: string };
type Entry = { id: string; summary: Record<string, Json>; detail: ArtifactRef };
type Branch = { ref: ArtifactRef; first: string; last: string; count: number; height: number };
type TextBranch = { ref: ArtifactRef; bytes: number; height: number };
type Node = { schema: 1; type: "leaf"; kind: ArtifactKind; entries: Entry[] }
  | { schema: 1; type: "branch"; kind: ArtifactKind; children: Branch[] };
type Manifest = { schema: 1; type: "manifest"; context: ArtifactContext; roots: Record<ArtifactKind, Branch | null> };
export class ArtifactError extends Error {
  constructor(public code: string, message: string) { super(`${code}: ${message}`); }
}
function fail(code: string, message: string): never { throw new ArtifactError(code, message); }
const kinds: readonly ArtifactKind[] = ["company", "job", "reading"];
// Per-object/parser bounds, not company/archive quotas. Large details use a text tree.
export const ARTIFACT_MAX_BYTES = 2 * 1024 * 1024;
const TEXT_CHARS = 64 * 1024, DEFAULT_DETAIL_READ_BYTES = 8 * 1024 * 1024;
const LEAF_ENTRIES = 64, FANOUT = 32, MAX_HEIGHT = 10, PAGE_MAX = 100;
const encode = (text: string) => new TextEncoder().encode(text);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v) && Object.keys(v).sort().join(",") === keys.sort().join(",");
const integer = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const idValid = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512 && !/[\u0000-\u001f]/.test(v);
const kindValid = (v: unknown): v is ArtifactKind => kinds.includes(v as ArtifactKind);
const hashValid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
function contextValid(v: unknown): v is ArtifactContext {
  if (!exact(v, ["inputHash", "evaluationDay"]) || !hashValid(v.inputHash) || typeof v.evaluationDay !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.evaluationDay)) return false;
  const date = new Date(v.evaluationDay + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v.evaluationDay;
}
function refValid(v: unknown): v is ArtifactRef {
  return exact(v, ["key", "hash", "bytes"]) && hashValid(v.hash) && v.key === `objects/${v.hash}.json`
    && integer(v.bytes, 1) && v.bytes <= ARTIFACT_MAX_BYTES;
}
function branchValid(v: unknown): v is Branch {
  return exact(v, ["ref", "first", "last", "count", "height"]) && refValid(v.ref)
    && idValid(v.first) && idValid(v.last) && v.first <= v.last && integer(v.count, 1)
    && integer(v.height) && v.height <= MAX_HEIGHT;
}
function textBranchValid(v: unknown): v is TextBranch {
  return exact(v, ["ref", "bytes", "height"]) && refValid(v.ref) && integer(v.bytes, 1)
    && integer(v.height) && v.height <= MAX_HEIGHT;
}
/** Stable JSON with explicit failure on values JSON.stringify would silently drop/coerce. */
export function artifactJson(value: unknown, depth = 0): string {
  if (depth > 40) return fail("ARTIFACT-SCHEMA", "JSON depth exceeded");
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${Array.from(value, v => artifactJson(v, depth + 1)).join(",")}]`;
  if (record(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${artifactJson(value[k], depth + 1)}`).join(",")}}`;
  return fail("ARTIFACT-SCHEMA", "Expected finite JSON values");
}

/** JSON.parse already produces ordinary JSON containers. Check the producer's
 * finite-value/depth contract without sorting keys or allocating canonical text. */
function assertParsedJson(value: unknown, depth = 0): void {
  if (depth > 40) fail("ARTIFACT-SCHEMA", "JSON depth exceeded");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (Array.isArray(value)) { for (const child of value) assertParsedJson(child, depth + 1); return; }
  if (record(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    for (const child of Object.values(value)) assertParsedJson(child, depth + 1);
    return;
  }
  fail("ARTIFACT-SCHEMA", "Expected finite JSON values");
}

export function buildArtifacts(rows: readonly ArtifactRow[], context: ArtifactContext) {
  if (!contextValid(context)) fail("ARTIFACT-CONTEXT", "Expected source hash and real UTC date");
  const objects = new Map<string, Uint8Array>();
  const put = (value: unknown): ArtifactRef => {
    const bytes = encode(artifactJson(value));
    if (bytes.length > ARTIFACT_MAX_BYTES) fail("ARTIFACT-SIZE", "Object needs explicit chunking; no data was published");
    const hash = sha(bytes), key = `objects/${hash}.json`;
    objects.set(key, bytes); return { key, hash, bytes: bytes.length };
  };
  const grouped = new Map(kinds.map(kind => [kind, [] as Entry[]]));
  function detailRef(row: ArtifactRow): ArtifactRef {
    const value = { schema: 1, type: "detail", kind: row.kind, id: row.id, value: row.detail };
    if (encode(artifactJson(value)).length <= ARTIFACT_MAX_BYTES) return put(value);
    const text = artifactJson(row.detail); let level: TextBranch[] = [];
    for (let offset = 0; offset < text.length;) {
      let end = Math.min(offset + TEXT_CHARS, text.length);
      // Keep surrogate pairs together; each fragment has independently valid UTF-8.
      const last = text.charCodeAt(end - 1); if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
      const part = text.slice(offset, end); offset = end;
      level.push({ ref: put({ schema: 1, type: "text-chunk", text: part }), bytes: encode(part).length, height: 0 });
    }
    while (level.length > 1) {
      const next: TextBranch[] = [];
      for (let i = 0; i < level.length; i += FANOUT) {
        const children = level.slice(i, i + FANOUT), height = children[0].height + 1;
        if (height > MAX_HEIGHT) fail("ARTIFACT-SIZE", "Text tree requires a schema upgrade");
        next.push({ ref: put({ schema: 1, type: "text-branch", children }), bytes: children.reduce((n, c) => n + c.bytes, 0), height });
      }
      level = next;
    }
    return put({ schema: 1, type: "detail-stream", kind: row.kind, id: row.id, body: level[0] });
  }
  const seen = new Set<string>();
  for (const row of rows) {
    if (!exact(row, ["kind", "id", "summary", "detail"]) || !kindValid(row.kind) || !idValid(row.id) || !record(row.summary) || !record(row.detail))
      fail("ARTIFACT-SCHEMA", "Invalid projection row");
    const key = `${row.kind}:${row.id}`;
    if (seen.has(key)) fail("ARTIFACT-DUPLICATE", "Duplicate logical ID");
    seen.add(key);
    const detail = detailRef(row);
    // Clone so later mutable caller edits cannot alter the index under construction.
    grouped.get(row.kind)!.push({ id: row.id, summary: JSON.parse(artifactJson(row.summary)), detail });
  }
  const roots = {} as Manifest["roots"];
  for (const kind of kinds) {
    const entries = grouped.get(kind)!.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    let level: Branch[] = [];
    for (let i = 0; i < entries.length;) {
      let size = Math.min(LEAF_ENTRIES, entries.length - i);
      // Wide summaries split by bytes too; never silently truncate a row.
      while (size > 1 && encode(artifactJson({ schema: 1, type: "leaf", kind, entries: entries.slice(i, i + size) })).length > ARTIFACT_MAX_BYTES) size = Math.ceil(size / 2);
      const part = entries.slice(i, i + size); i += size;
      level.push({ ref: put({ schema: 1, type: "leaf", kind, entries: part }), first: part[0].id, last: part.at(-1)!.id, count: part.length, height: 0 });
    }
    while (level.length > 1) {
      const next: Branch[] = [];
      for (let i = 0; i < level.length; i += FANOUT) {
        const children = level.slice(i, i + FANOUT), height = children[0].height + 1;
        if (height > MAX_HEIGHT) fail("ARTIFACT-SIZE", "Index depth requires a schema upgrade");
        next.push({ ref: put({ schema: 1, type: "branch", kind, children }), first: children[0].first, last: children.at(-1)!.last,
          count: children.reduce((n, c) => n + c.count, 0), height });
      }
      level = next;
    }
    roots[kind] = level[0] ?? null;
  }
  const manifest = put({ schema: 1, type: "manifest", context, roots });
  return { manifest, objects };
}

export type ArtifactGet = (key: string) => Promise<Uint8Array | null>;
/** Private JSON indexes contain no getters/prototypes; copy containers, share immutable strings. */
function copyJson(value: Json): Json {
  if (Array.isArray(value)) return value.map(copyJson);
  if (value !== null && typeof value === 'object') {
    const copy = { ...value };
    for (const key of Object.keys(copy)) copy[key] = copyJson(copy[key]);
    return copy;
  }
  return value;
}
/** Pins one release/context. No global cache, cookies, implicit latest-pointer read or hidden retries. */
export async function openArtifacts(ref: ArtifactRef, get: ArtifactGet, expected: ArtifactContext, { maxDetailBytes = DEFAULT_DETAIL_READ_BYTES } = {}) {
  if (!contextValid(expected)) fail("ARTIFACT-CONTEXT", "Invalid expected context");
  if (!integer(maxDetailBytes, 1)) fail("ARTIFACT-READ-BUDGET", "Invalid materialization budget");
  async function load(reference: ArtifactRef): Promise<unknown> {
    if (!refValid(reference)) fail("ARTIFACT-REF", "Invalid object address");
    let bytes: Uint8Array | null;
    try { bytes = await get(reference.key); } catch { return fail("ARTIFACT-IO", "Object read failed"); }
    if (bytes === null) fail("ARTIFACT-MISSING", "Referenced object is unavailable");
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== reference.bytes || sha(bytes) !== reference.hash)
      fail("ARTIFACT-INTEGRITY", "Object length/hash mismatch");
    try {
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      assertParsedJson(value); // Same finite-value/depth contract, including 1e400 overflow.
      return value;
    } catch { return fail("ARTIFACT-SCHEMA", "Invalid or out-of-contract UTF-8 JSON"); }
  }
  // Request-local decoded indexes only. No pointer, clock or parsed object crosses
  // requests; detail/text bodies remain on the bounded streaming path below.
  const indexes = new Map<string, { bytes: number; value: unknown }>();
  const pendingIndexes = new Map<string, { bytes: number; task: Promise<unknown> }>();
  let indexBytes = 0;
  async function index(reference: ArtifactRef): Promise<unknown> {
    if (!refValid(reference)) fail("ARTIFACT-REF", "Invalid object address");
    const cached = indexes.get(reference.key), pending = pendingIndexes.get(reference.key);
    if ((cached && cached.bytes !== reference.bytes) || (pending && pending.bytes !== reference.bytes))
      fail("ARTIFACT-INTEGRITY", "Conflicting index length");
    if (cached) return cached.value;
    if (pending) return pending.task;
    const task = load(reference).then(value => {
      while (indexBytes + reference.bytes > 4 * 1024 * 1024 || indexes.size >= 128) {
        const oldest = indexes.keys().next().value!;
        indexBytes -= indexes.get(oldest)!.bytes; indexes.delete(oldest);
      }
      indexes.set(reference.key, {bytes: reference.bytes, value}); indexBytes += reference.bytes;
      return value;
    }).finally(() => pendingIndexes.delete(reference.key));
    pendingIndexes.set(reference.key, {bytes: reference.bytes, task});
    return task;
  }
  const raw = await load(ref);
  if (!exact(raw, ["schema", "type", "context", "roots"]) || raw.schema !== 1 || raw.type !== "manifest" || !contextValid(raw.context)
    || !exact(raw.roots, [...kinds]) || !Object.values(raw.roots).every(v => v === null || branchValid(v)))
    fail("ARTIFACT-SCHEMA", "Invalid manifest");
  const manifest = raw as unknown as Manifest;
  if (artifactJson(manifest.context) !== artifactJson(expected)) fail("ARTIFACT-CONTEXT", "Source or evaluation date changed; reproject before comparing");
  async function node(branch: Branch, kind: ArtifactKind): Promise<Node> {
    const value = await index(branch.ref);
    if (branch.height === 0) {
      if (!exact(value, ["schema", "type", "kind", "entries"]) || value.schema !== 1 || value.type !== "leaf" || value.kind !== kind
        || !Array.isArray(value.entries) || value.entries.length < 1 || value.entries.length > LEAF_ENTRIES
        || !value.entries.every(e => exact(e, ["id", "summary", "detail"]) && idValid(e.id) && record(e.summary) && refValid(e.detail)))
        fail("ARTIFACT-SCHEMA", "Invalid leaf");
      const leaf = value as unknown as Extract<Node, { type: "leaf" }>;
      const entries = leaf.entries;
      if (entries.length !== branch.count || entries[0].id !== branch.first || entries.at(-1)!.id !== branch.last
        || entries.some((e, i) => i > 0 && entries[i - 1].id >= e.id)) fail("ARTIFACT-SCHEMA", "Leaf range/count mismatch");
      return leaf;
    }
    if (!exact(value, ["schema", "type", "kind", "children"]) || value.schema !== 1 || value.type !== "branch" || value.kind !== kind
      || !Array.isArray(value.children) || value.children.length < 1 || value.children.length > FANOUT || !value.children.every(branchValid))
      fail("ARTIFACT-SCHEMA", "Invalid branch");
    const parent = value as unknown as Extract<Node, { type: "branch" }>;
    const children = parent.children;
    if (children[0].first !== branch.first || children.at(-1)!.last !== branch.last
      || children.reduce((n, c) => n + c.count, 0) !== branch.count
      || children.some((c, i) => c.height !== branch.height - 1 || (i > 0 && children[i - 1].last >= c.first)))
      fail("ARTIFACT-SCHEMA", "Branch range/count/height mismatch");
    return parent;
  }
  function root(kind: ArtifactKind) {
    if (!kindValid(kind)) fail("ARTIFACT-SCHEMA", "Unknown collection");
    return manifest.roots[kind];
  }
  async function lookup(kind: ArtifactKind, id: string): Promise<{ bytes: number; chunks: AsyncIterable<string> } | null> {
      if (!idValid(id)) fail("ARTIFACT-SCHEMA", "Invalid logical ID");
      let branch = root(kind);
      while (branch) {
        if (id < branch.first || id > branch.last) return null;
        const value = await node(branch, kind);
        if (value.type === "branch") { branch = value.children.find(c => c.first <= id && c.last >= id) ?? null; continue; }
        const entry = value.entries.find(e => e.id === id);
        if (!entry) return null;
        const detail = await load(entry.detail);
        if (exact(detail, ["schema", "type", "kind", "id", "body"]) && detail.schema === 1 && detail.type === "detail-stream"
          && detail.kind === kind && detail.id === id && textBranchValid(detail.body))
          return { bytes: detail.body.bytes, chunks: textChunks(detail.body) };
        if (!exact(detail, ["schema", "type", "kind", "id", "value"]) || detail.schema !== 1 || detail.type !== "detail" || detail.kind !== kind
          || detail.id !== id || !record(detail.value)) fail("ARTIFACT-SCHEMA", "Detail identity mismatch");
        const text = artifactJson(detail.value);
        return { bytes: encode(text).length, chunks: (async function* () { yield text; })() };
      }
      return null;
  }
  async function* textChunks(branch: TextBranch): AsyncGenerator<string> {
    const value = await load(branch.ref);
    if (branch.height === 0) {
      if (!exact(value, ["schema", "type", "text"]) || value.schema !== 1 || value.type !== "text-chunk"
        || typeof value.text !== "string" || value.text.length > TEXT_CHARS || encode(value.text).length !== branch.bytes)
        fail("ARTIFACT-SCHEMA", "Invalid text chunk");
      yield value.text; return;
    }
    if (!exact(value, ["schema", "type", "children"]) || value.schema !== 1 || value.type !== "text-branch"
      || !Array.isArray(value.children) || value.children.length < 1 || value.children.length > FANOUT
      || !value.children.every(textBranchValid)) fail("ARTIFACT-SCHEMA", "Invalid text branch");
    const children = value.children as TextBranch[];
    if (children.some(c => c.height !== branch.height - 1) || children.reduce((n, c) => n + c.bytes, 0) !== branch.bytes)
      fail("ARTIFACT-SCHEMA", "Text byte count/height mismatch");
    for (const child of children) yield* textChunks(child);
  }
  return {
    /** Verified fragments of the detail value's JSON, without allocating the whole body.
     * Callers must finish validation before publishing a streamed result; partial output is not a valid record.
     */
    async streamDetail(kind: ArtifactKind, id: string): Promise<AsyncIterable<string> | null> {
      return (await lookup(kind, id))?.chunks ?? null;
    },
    async get(kind: ArtifactKind, id: string): Promise<Record<string, Json> | null> {
      const found = await lookup(kind, id); if (!found) return null;
      if (found.bytes > maxDetailBytes) fail("ARTIFACT-READ-BUDGET", "Use a bounded streaming consumer for this detail");
      const chunks: string[] = []; for await (const text of found.chunks) chunks.push(text);
      let value: unknown;
      try { value = JSON.parse(chunks.join("")); assertParsedJson(value); }
      catch { return fail("ARTIFACT-SCHEMA", "Invalid materialized JSON"); }
      if (!record(value)) fail("ARTIFACT-SCHEMA", "Detail must be an object");
      return value as Record<string, Json>;
    },
    async list(kind: ArtifactKind, offset: number, limit: number) {
      if (!integer(offset) || !integer(limit, 1) || limit > PAGE_MAX || !Number.isSafeInteger(offset + limit)) fail("ARTIFACT-PAGE", "Invalid page bounds");
      const branch = root(kind), total = branch?.count ?? 0, items: { id: string; summary: Record<string, Json> }[] = [];
      async function visit(part: Branch, start: number) {
        if (start >= offset + limit || start + part.count <= offset) return;
        const value = await node(part, kind);
        if (value.type === "leaf") {
          items.push(...value.entries.slice(Math.max(0, offset - start), offset + limit - start).map(e => ({ id: e.id, summary: copyJson(e.summary) as Record<string, Json> })));
        } else { let pos = start; for (const child of value.children) { await visit(child, pos); pos += child.count; } }
      }
      if (branch) await visit(branch, 0);
      return { items, total, nextOffset: offset + items.length < total ? offset + items.length : null };
    },
  };
}
