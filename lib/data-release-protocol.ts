/** Local, transport-independent data publication protocol.
 *
 * verified -> unverified -> verified
 *                        -> held (safe previous data, or unavailable)
 *
 * Produces conditional-write PLANS, never writes to R2 or authorizes publication.
 * The future coordinator must obtain real gate/live/recovery evidence from the
 * existing verified inputs, check current main/app, and execute an atomic CAS.
 * Hash-shaped strings and caller-supplied evidence are not authenticity proofs.
 */
export type DataReleaseRef = { id: string; schema: number; sourceCommit: string; inputHash: string };
export type ReleaseAuthority = { commit: string; inputHash: string; correctionHash: string; day: string };
export type ReleaseContext = { appFingerprint: string; dataSchema: number; authority: ReleaseAuthority };
export type ReleaseEvidence = {
  release: DataReleaseRef;
  context: ReleaseContext;
  verdict: "allow" | "deny";
} & ({ stage: "candidate" | "recovery" } | {
  stage: "live"; promotion: { operationId: string; generation: number };
});
export type DataPointer = {
  schema: 1;
  generation: number;
  state: "verified" | "unverified" | "held";
  active: DataReleaseRef | null;
  previous: DataReleaseRef | null;
  operationId: string;
  appFingerprint: string;
  authority: ReleaseAuthority;
};
export type ObservedDataPointer = { etag: string; pointer: DataPointer };
export type DataWritePlan = { expectedEtag: string; next: DataPointer };

export class DataReleaseError extends Error {
  constructor(readonly code: string, reason: string) {
    super(`${code}: ${reason} No write was performed. See docs/data-release-rehearsal.md.`);
    this.name = "DataReleaseError";
  }
}
function fail(code: string, reason: string): never { throw new DataReleaseError(code, reason); }
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("DATA-INVALID", "Expected an object; inspect the input contract.");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key)))
    fail("DATA-INVALID", "Missing or unknown fields; use the declared schema.");
  return row;
}
function text(value: unknown, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) fail("DATA-INVALID", "Invalid identity or date; inspect the input contract.");
  return value;
}
const sha256 = (v: unknown) => text(v, /^[a-f0-9]{64}$/);
const sha1 = (v: unknown) => text(v, /^[a-f0-9]{40}$/);
const operation = (v: unknown) => text(v, /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/);
function integer(value: unknown, minimum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum)
    fail("DATA-INVALID", "Expected a safe integer within the protocol domain.");
  return value;
}
function release(value: unknown): DataReleaseRef {
  const r = object(value, ["id", "schema", "sourceCommit", "inputHash"]);
  return { id: sha256(r.id), schema: integer(r.schema, 1), sourceCommit: sha1(r.sourceCommit), inputHash: sha256(r.inputHash) };
}
function authority(value: unknown): ReleaseAuthority {
  const r = object(value, ["commit", "inputHash", "correctionHash", "day"]);
  const day = text(r.day, /^\d{4}-\d{2}-\d{2}$/);
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day)
    fail("DATA-INVALID", "Invalid evaluation day; supply a real UTC date.");
  return { commit: sha1(r.commit), inputHash: sha256(r.inputHash), correctionHash: sha256(r.correctionHash), day };
}
function context(value: unknown): ReleaseContext {
  const r = object(value, ["appFingerprint", "dataSchema", "authority"]);
  return { appFingerprint: sha256(r.appFingerprint), dataSchema: integer(r.dataSchema, 1), authority: authority(r.authority) };
}
function evidence(value: unknown): ReleaseEvidence {
  const live = !!value && typeof value === "object" && "stage" in value && value.stage === "live";
  const r = object(value, ["stage", "release", "context", "verdict", ...(live ? ["promotion"] : [])]);
  if (r.stage !== "candidate" && r.stage !== "live" && r.stage !== "recovery") fail("DATA-INVALID", "Unknown evidence stage.");
  if (r.verdict !== "allow" && r.verdict !== "deny") fail("DATA-INVALID", "Unknown evidence verdict.");
  const base: Pick<ReleaseEvidence, "release" | "context" | "verdict"> = { release: release(r.release), context: context(r.context), verdict: r.verdict };
  if (r.stage === "live") {
    const p = object(r.promotion, ["operationId", "generation"]);
    return { ...base, stage: "live", promotion: { operationId: operation(p.operationId), generation: integer(p.generation, 0) } };
  }
  return { ...base, stage: r.stage };
}
export function parseDataPointer(value: unknown): DataPointer {
  const r = object(value, ["schema", "generation", "state", "active", "previous", "operationId", "appFingerprint", "authority"]);
  if (r.schema !== 1 || (r.state !== "verified" && r.state !== "unverified" && r.state !== "held"))
    fail("DATA-INVALID", "Unknown pointer schema/state; do not treat it as an empty channel.");
  const active = r.active === null ? null : release(r.active);
  const previous = r.previous === null ? null : release(r.previous);
  if ((r.state !== "held" && !active) || (r.state === "unverified" && !previous && r.generation !== 0))
    fail("DATA-INVALID", "The pointer state lacks its required release reference.");
  return { schema: 1, generation: integer(r.generation, 0), state: r.state, active, previous,
    operationId: operation(r.operationId), appFingerprint: sha256(r.appFingerprint), authority: authority(r.authority) };
}
function observed(value: ObservedDataPointer): ObservedDataPointer {
  const r = object(value, ["etag", "pointer"]);
  return { etag: text(r.etag, /^[a-zA-Z0-9"._:\-]{1,128}$/), pointer: parseDataPointer(r.pointer) };
}
function nextGeneration(pointer: DataPointer) {
  if (pointer.generation === Number.MAX_SAFE_INTEGER) fail("DATA-GENERATION", "Generation exhausted; migrate the numeric representation before writing.");
  return pointer.generation + 1;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function matches(value: unknown, stage: ReleaseEvidence["stage"], ref: DataReleaseRef, ctx: ReleaseContext, pending?: DataPointer): boolean {
  try {
    const proof = evidence(value);
    const attemptMatches = proof.stage !== "live" || (pending && proof.promotion.operationId === pending.operationId && proof.promotion.generation === pending.generation);
    return !!attemptMatches && proof.verdict === "allow" && proof.stage === stage && same(proof.release, ref) && same(proof.context, ctx) && ref.schema === ctx.dataSchema;
  } catch (error) { if (error instanceof DataReleaseError) return false; throw error; }
}
function fresh(ref: DataReleaseRef, ctx: ReleaseContext) {
  if (ref.sourceCommit !== ctx.authority.commit || ref.inputHash !== ctx.authority.inputHash)
    fail("DATA-STALE-SOURCE", "Candidate source differs from observed main/input; revalidate the latest input, do not refresh only the ETag.");
  if (ref.schema !== ctx.dataSchema) fail("DATA-SCHEMA", "Candidate is incompatible with the current app; deploy a compatible reader first.");
}
function sameApp(pointer: DataPointer, ctx: ReleaseContext) {
  if (pointer.appFingerprint !== ctx.appFingerprint)
    fail("DATA-APP", "App fingerprint changed; this data-only operation must be revalidated by the coordinator.");
}

/** Initial app-scoped channel; caller must use If-None-Match, never overwrite another deployment. */
export function initializeDataPromotion(candidate:DataReleaseRef,runtime:ReleaseContext,proof:unknown,operationId:string):DataPointer {
  const ref=release(candidate),ctx=context(runtime),id=operation(operationId);fresh(ref,ctx);
  if(!matches(proof,'candidate',ref,ctx))fail('DATA-EVIDENCE','Initial candidate must be verified from exact main.');
  return {schema:1,generation:0,state:'unverified',active:ref,previous:null,operationId:id,appFingerprint:ctx.appFingerprint,authority:ctx.authority};
}

export function beginDataPromotion(current: ObservedDataPointer, candidate: DataReleaseRef, runtime: ReleaseContext, proof: unknown, operationId: string): DataWritePlan {
  const { etag, pointer } = observed(current);
  const ref = release(candidate), ctx = context(runtime), id = operation(operationId);
  if (pointer.state !== "verified") fail("DATA-HELD", `Channel is ${pointer.state}; reconcile the existing operation before a new promotion.`);
  sameApp(pointer, ctx);
  fresh(ref, ctx);
  if (!matches(proof, "candidate", ref, ctx)) fail("DATA-EVIDENCE", "Exact candidate evidence is missing/stale/denied; run the candidate gate.");
  if (ref.id === pointer.active!.id) fail("DATA-NO-CHANGE", "Release already active; skip promotion.");
  if (id === pointer.operationId) fail("DATA-OPERATION", "Operation ID was reused; reconcile its existing result.");
  return { expectedEtag: etag, next: { schema: 1, generation: nextGeneration(pointer), state: "unverified",
    active: ref, previous: pointer.active, operationId: id, appFingerprint: ctx.appFingerprint, authority: ctx.authority } };
}
function owned(current: ObservedDataPointer, start: DataWritePlan, ctx: ReleaseContext) {
  const read = observed(current), expected = parseDataPointer(start.next);
  if (expected.state !== "unverified" || !same(read.pointer, expected))
    fail("DATA-OWNERSHIP", `Pending operation/generation changed (expected ${expected.operationId}/${expected.generation}, observed ${read.pointer.operationId}/${read.pointer.generation}); preserve current state.`);
  sameApp(read.pointer, ctx);
  return read;
}
export function acceptDataPromotion(current: ObservedDataPointer, start: DataWritePlan, runtime: ReleaseContext, proof: unknown): DataWritePlan {
  const ctx = context(runtime), { etag, pointer } = owned(current, start, ctx);
  fresh(pointer.active!, ctx);
  if (!matches(proof, "live", pointer.active!, ctx, pointer)) fail("DATA-EVIDENCE", "Live evidence does not match this operation/generation/release/current authority/day; verify again before accepting.");
  return { expectedEtag: etag, next: { ...pointer, generation: nextGeneration(pointer), state: "verified", authority: ctx.authority } };
}
export function holdDataPromotion(current: ObservedDataPointer, start: DataWritePlan, runtime: ReleaseContext, recovery: unknown): DataWritePlan {
  const ctx = context(runtime), { etag, pointer } = owned(current, start, ctx);
  // Historical verified status is never recovery authority. Missing or stale
  // evidence serves no data; it must not revive corrected/withdrawn material.
  const safe = pointer.previous && matches(recovery, "recovery", pointer.previous, ctx);
  return { expectedEtag: etag, next: { ...pointer, generation: nextGeneration(pointer), state: "held",
    active: safe ? pointer.previous : null, authority: ctx.authority } };
}

/** A negative/old read cannot rule out a write that is still in flight.
 * Never reissue with a fresh ETag or start the opposite transition on "unknown".
 */
export function reconcileDataWrite(plan: DataWritePlan, current: ObservedDataPointer | null): "committed" | "superseded" | "unknown" {
  const expected = parseDataPointer(plan.next);
  if (current === null) return "unknown";
  const { pointer } = observed(current);
  if (same(pointer, expected)) return "committed";
  if (pointer.generation >= expected.generation) return "superseded";
  return "unknown";
}
