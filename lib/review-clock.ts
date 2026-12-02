/** The synthetic snapshot's date. scripts/demo-data.ts writes every record as of this day. */
export const DEMO_DATE = "2026-10-22";
/**
 * The review edition's request clock: noon in Korea on DEMO_DATE. The runtime hides postings
 * that were not confirmed in the last 48 hours, so a frozen snapshot read at the wall clock
 * would list no postings at all. Reading it at its own date keeps every rule unchanged.
 */
export const REVIEW_NOW = `${DEMO_DATE}T03:00:00.000Z`;
