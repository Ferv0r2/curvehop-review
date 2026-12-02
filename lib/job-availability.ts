import type { Job, SourceState, SourceFreshness } from "./jobs";

/** Shared observation freshness; unknown deadline never means evergreen. */
export const JOB_FRESHNESS_MS = 48 * 60 * 60 * 1000;

export function sourceFreshness(state: SourceState, now: Date): SourceFreshness {
  const last = state.lastSuccessAt, at = now.getTime();
  const success = explicitDeadline(last), checked = explicitDeadline(state.checkedAt);
  const valid = Number.isFinite(at) && Number.isFinite(success) && Number.isFinite(checked)
    && success <= checked && checked <= at;
  return { state: state.status === "error" ? "error" : !valid ? "unobserved"
    : at - success > JOB_FRESHNESS_MS ? "stale" : "ok", lastSuccessAt: last, empty: state.errorCode === "empty" };
}

/** Explicit instant only: timezone-free and rollover dates must not silently become deadlines. */
export function explicitDeadline(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return NaN;
  const [, y, m, d, h, minute, second, zone] = parts;
  const days = new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  if (Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > days || Number(h) > 23 || Number(minute) > 59 || Number(second) > 59
      || (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) return NaN;
  return Date.parse(value);
}

export type JobAvailability = "current" | "expired" | "unverified";
export type AvailabilityJob = Pick<Job, "source" | "sourceBoard" | "fetchedAt" | "closesAt">;
/** O(sources + jobs). The request clock is explicit; never mutate or persist this view.
 * A missing deadline does not establish evergreen hiring; a failed read does not prove closure.
 */
export function jobAvailabilityForSources(sources: readonly SourceState[], now: Date): (job: AvailabilityJob) => JobAvailability {
  const at = now.getTime(), byKey = new Map<string, SourceState>();
  const duplicate = new Set<string>();
  for (const source of sources) { const key = `${source.provider ?? "greenhouse"}:${source.board}`; if (byKey.has(key)) duplicate.add(key); byKey.set(key, source); }
  return job => {
    if (!Number.isFinite(at)) return "unverified";
    if (job.closesAt != null) {
      const deadline = explicitDeadline(job.closesAt);
      if (!Number.isFinite(deadline)) return "unverified";
      if (deadline <= at) return "expired";
    }
    const key = `${job.source}:${job.sourceBoard}`, source = byKey.get(key), fetched = explicitDeadline(job.fetchedAt);
    if (!source || duplicate.has(key) || sourceFreshness(source, now).state !== "ok" || source.errorCode === "empty"
      || !Number.isFinite(fetched) || fetched > at || fetched > explicitDeadline(source.lastSuccessAt)
      || at - fetched > JOB_FRESHNESS_MS) return "unverified";
    return "current";
  };
}

