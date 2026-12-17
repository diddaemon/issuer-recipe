import type { Operation } from "effection";

/** Who a credential goes to. `{tenant, email}` names a holder in another tenant, which must grant the issuer. */
export type Recipient = { email: string } | { aid: string } | { tenant: string; email: string };

/** One of the issuer's operations as diddaemon reports it. */
export interface RemoteCredential {
  operationId: string;
  state: "pending" | "issued" | "failed" | "revoking" | "revoked";
  reason: string | null;
  said: string | null;
}

/**
 * The part of diddaemon's issuer client the recipe uses. The organization's login stays inside
 * it; the issuing keys stay in diddaemon's agent.
 */
export interface IssuerConnection {
  /** The organization's root AID. */
  readonly aid: string;
  /** Start an issuance. The same `operationId` twice is the same operation. */
  issue(input: {
    schema: string;
    recipient: Recipient;
    attributes: Record<string, unknown>;
    operationId: string;
  }): Operation<void>;
  /** Every operation this organization started: the one read the poller makes. */
  list(): Operation<RemoteCredential[]>;
  revoke(operationId: string): Operation<void>;
}

/** A diddaemon answer that is not success. `status` 0 means it could not be reached. */
export class DiddaemonError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message = `diddaemon answered ${status} ${code}`) {
    super(message);
    this.name = "DiddaemonError";
    this.status = status;
    this.code = code;
  }
}

/** Any thrown value as a {@link DiddaemonError}: the client's typed errors keep status and code. */
export function asDiddaemonError(error: unknown): DiddaemonError {
  if (error instanceof DiddaemonError) return error;
  const value = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  if (value && typeof value.status === "number" && typeof value.code === "string")
    return new DiddaemonError(value.status, value.code, typeof value.message === "string" ? value.message : undefined);
  return new DiddaemonError(0, "unreachable", "diddaemon could not be reached");
}

const STATES = new Set<RemoteCredential["state"]>(["pending", "issued", "failed", "revoking", "revoked"]);
const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);

/** One row of `GET /v1/issuer/credentials` as the recipe reads it. */
export function remoteCredential(row: Record<string, unknown>): RemoteCredential | null {
  const operationId = text(row.operation_id) ?? text(row.operationId);
  const state = text(row.state) as RemoteCredential["state"] | null;
  if (!operationId || !state || !STATES.has(state)) return null;
  const credential = row.credential as Record<string, unknown> | null | undefined;
  return { operationId, state, reason: text(row.reason), said: text(row.said) ?? text(credential?.said) };
}
