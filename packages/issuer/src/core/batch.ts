/**
 * Issuance states. A batch has no state of its own: it is the issuances it started, so
 * "2 of 3 issued" is a real outcome a resident sees.
 */
export const ISSUANCE_STATES = ["pending", "issued", "failed", "expired", "revoking", "revoked"] as const;
export type IssuanceState = (typeof ISSUANCE_STATES)[number];

/** States in which a person already holds, or is being offered, the credential. */
export const ACTIVE_STATES: ReadonlySet<IssuanceState> = new Set(["pending", "issued", "revoking"]);
/** States a retry starts again. */
export const RETRYABLE_STATES: ReadonlySet<IssuanceState> = new Set(["failed", "expired"]);

/**
 * Where a pending issuance stands, in order. The recipe's own queue knows the first three. The
 * last is all of diddaemon's operation, from accepting it to the wallet's acceptance: its issuer
 * client reports that operation only as pending, so the recipe claims no finer step.
 */
export const ISSUANCE_STEPS = ["queued", "finding_wallet", "submitting", "delivering"] as const;
export type IssuanceStep = (typeof ISSUANCE_STEPS)[number];

/** Why an issuance failed, as a stable code; the message is for people. */
export type FailureCode = "no_wallet" | "rejected" | "unavailable" | "expired" | "failed";

export interface BatchCounts {
  total: number;
  issued: number;
  pending: number;
  failed: number;
  revoked: number;
}

export function countStates(states: readonly IssuanceState[]): BatchCounts {
  const counts: BatchCounts = { total: states.length, issued: 0, pending: 0, failed: 0, revoked: 0 };
  for (const state of states) {
    if (state === "issued") counts.issued++;
    else if (state === "pending") counts.pending++;
    else if (state === "failed" || state === "expired") counts.failed++;
    else counts.revoked++;
  }
  return counts;
}

/** "2 of 3 issued", or "Issued" for a batch of one that is done. */
export function progressText(counts: BatchCounts): string {
  if (counts.total === 1) {
    if (counts.issued) return "Issued";
    if (counts.pending) return "Waiting for your wallet";
    if (counts.failed) return "Not issued";
    return "Revoked";
  }
  return `${counts.issued} of ${counts.total} issued`;
}

/** True once nothing in the batch can still change without someone acting. */
export const settled = (counts: BatchCounts) => counts.pending === 0;
