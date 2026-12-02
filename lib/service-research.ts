import { dirname, resolve } from "node:path";
import { readResearch, researchPath, type ResearchRead, type ResearchReadOptions } from "./research-store";
import { readWikiRelations, type WikiRelationsRead } from "./relations-store";
import { resolveCurrentKnowledge } from "./current-knowledge";
import { readingKnowledgeReady } from "./reading-journey";
import type { ResearchPack } from "./research";

export type ServiceResearchRead =
  | (Extract<ResearchRead, { status: "ok" }> & {
      rawPack: ResearchPack;
      /** Shared clock for correction checks and public projections. Legacy constructed views may omit it. */
      evaluatedAt?: string;
      readingConnectionsReady: boolean;
      relationsInput: WikiRelationsRead;
      suppressedGuideIds: string[];
      pendingGuideIds: string[];
    })
  | Exclude<ResearchRead, { status: "ok" }>;

/**
 * Site-only projection. Keep raw references for relation validation and temporal links.
 * `validationTime` (unset for the site: the wall clock) also dates correction checks, so a
 * caller with a fixed clock (scripts/content-metrics.ts --now) sees one consistent view.
 */
export async function readServiceResearch(
  path = researchPath(),
  options: ResearchReadOptions = {},
): Promise<ServiceResearchRead> {
  const now = new Date((options.validationTime ?? new Date()).getTime());
  const read = await readResearch(path, { ...options, validationTime: now });
  if (read.status !== "ok") return read;
  const relationsInput = await readWikiRelations(dirname(dirname(resolve(path))));
  return evaluateServiceResearch(read, relationsInput, now);
}

/** Evaluate validated raw inputs with one clock; no I/O and no mutation of audit history. */
export function evaluateServiceResearch(
  read: Extract<ResearchRead, { status: "ok" }>, relationsInput: WikiRelationsRead, now: Date,
): Extract<ServiceResearchRead, { status: "ok" }> {
  const evaluatedAt = now.toISOString();
  const clock = new Date(evaluatedAt);
  const readingConnectionsReady = readingKnowledgeReady(read.pack, relationsInput, clock);
  const current = resolveCurrentKnowledge(read.pack, relationsInput, clock);
  return { ...read, pack: current.pack, rawPack: read.pack, relationsInput, readingConnectionsReady, evaluatedAt,
    suppressedGuideIds: current.suppressedGuideIds, pendingGuideIds: current.pendingGuideIds };
}
