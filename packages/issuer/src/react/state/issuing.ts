import { ACTIVE_STATES, RETRYABLE_STATES, countStates, type BatchCounts } from "../../core/batch.ts";
import { offeringsFor } from "../../core/validate.ts";
import type { IssuanceView, MeView } from "../../core/api.ts";
import type { IssuerDefinition, Offering } from "../../core/definition.ts";

/** One credential of a request as the person sees it: what it is, their record, and where it stands. */
export interface CredentialProgress {
  offering: Offering;
  /** The person's record behind it; null when the issuer holds none. */
  record: Record<string, string> | null;
  /** Its latest issuance; null when it was never requested. */
  issuance: IssuanceView | null;
}

/** What the one button of a request can do now. */
export type IssuePhase = "ready" | "sending" | "retry" | "done";

type Latest = MeView["latest"];

/** The credentials a set or offering id asks for, in the definition's order. */
export function credentialsOf(definition: IssuerDefinition, me: Pick<MeView, "records" | "latest">, request: string): CredentialProgress[] {
  const byId = new Map(definition.offerings.map((offering) => [offering.id, offering]));
  return (offeringsFor(definition, request) ?? [])
    .map((id) => byId.get(id))
    .filter((offering): offering is Offering => offering !== undefined)
    .map((offering) => ({
      offering,
      record: me.records[offering.id] ?? null,
      issuance: me.latest[offering.id] ?? null,
    }));
}

/** Changing without anyone acting: the page should keep reading it. */
export function isMoving(issuance: Pick<IssuanceView, "state">): boolean {
  return issuance.state === "pending" || issuance.state === "revoking";
}

/** Pending: on its way and not yet in the wallet. */
export function isSending(issuance: IssuanceView | null): boolean {
  return issuance?.state === "pending";
}

/** A failed or expired issuance, which a retry sends again. */
export function isRetryable({ issuance }: CredentialProgress): boolean {
  return issuance !== null && RETRYABLE_STATES.has(issuance.state);
}

/** The person holds a record for it and neither holds the credential nor had it revoked. */
export function isDue({ record, issuance }: CredentialProgress): boolean {
  if (!record) return false;
  if (!issuance) return true;
  const held = ACTIVE_STATES.has(issuance.state);
  const revoked = issuance.state === "revoked";
  return !held && !revoked;
}

/** What one click sends: a retry of each batch holding a failure, and a new batch for the rest. */
export function issuePlan(credentials: CredentialProgress[]): { retry: string[]; startNew: boolean } {
  const retry = [...new Set(credentials.filter(isRetryable).map((credential) => credential.issuance!.batch))];
  const untried = credentials.some((credential) => credential.record !== null && credential.issuance === null);
  return { retry, startNew: untried || retry.length === 0 };
}

/**
 * The latest issuances with `offerings` shown as queued: what the page shows from the click until
 * the server's own answer replaces it. An offering the server already reports active is left alone.
 */
export function withQueued(latest: Latest, offerings: readonly string[]): Latest {
  const next = { ...latest };
  for (const offering of offerings) {
    const current = latest[offering];
    if (current && ACTIVE_STATES.has(current.state)) continue;
    next[offering] = {
      id: `queued:${offering}`,
      batch: current?.batch ?? "",
      offering,
      state: "pending",
      step: "queued",
      failure: null,
      reason: null,
      said: null,
      updatedAt: current?.updatedAt ?? "",
    };
  }
  return next;
}

export function issuePhase(credentials: CredentialProgress[], submitting: boolean): IssuePhase {
  const sending = submitting || credentials.some((credential) => isSending(credential.issuance));
  if (sending) return "sending";
  if (credentials.some(isRetryable)) return "retry";
  if (credentials.some(isDue)) return "ready";
  return "done";
}

/** Counts over every credential of the request, started or not: "2 of 3 issued". */
export function progressCounts(credentials: CredentialProgress[]): BatchCounts {
  const started = credentials.flatMap((credential) => (credential.issuance ? [credential.issuance.state] : []));
  return { ...countStates(started), total: credentials.length };
}
