import type { IssuerDefinition } from "./definition.ts";
import type { BatchCounts, FailureCode, IssuanceState, IssuanceStep } from "./batch.ts";

/** `GET /api/issuer` */
export interface PublicIssuer {
  id: string;
  name: string;
  /** The issuer's root AID. */
  aid: string;
  offerings: { id: string; schema: string }[];
  definition: IssuerDefinition;
  /** Where residents open or create their wallet; null when the issuer does not say. */
  walletUrl: string | null;
}

/** `GET /api/session`: the gate is open; a person is signed in when `person` is set. */
export interface SessionView {
  gate: boolean;
  person: PersonView | null;
}

export interface PersonView {
  id: string;
  displayName: string;
  /** The wallet email, masked: m***@example.test. */
  maskedEmail: string;
}

export interface IssuanceView {
  id: string;
  batch: string;
  offering: string;
  state: IssuanceState;
  /** Where a pending issuance stands; null in every other state. */
  step: IssuanceStep | null;
  /** A stable code, set when failed or expired. */
  failure: FailureCode | null;
  /** For people, set when failed or expired. */
  reason: string | null;
  said: string | null;
  updatedAt: string;
}

export interface BatchView {
  id: string;
  /** The set or offering id the batch was made for. */
  request: string;
  createdAt: string;
  issuances: IssuanceView[];
  counts: BatchCounts;
}

/** `GET /api/me` */
export interface MeView {
  person: PersonView;
  /** The record behind each offering this person can be issued, as flat `key: value` strings. */
  records: Record<string, Record<string, string>>;
  /** The latest issuance of each offering, by offering id. */
  latest: Record<string, IssuanceView>;
}

/** `POST /api/batches` */
export interface BatchRequest {
  /** A set id or an offering id. */
  request: string;
  /** The same key returns the same batch. */
  idempotencyKey: string;
}

export interface StaffIssuanceView extends IssuanceView {
  person: { id: string; displayName: string; email: string };
}

/** `GET /api/staff/issuances` */
export interface StaffView {
  issuances: StaffIssuanceView[];
  people: { id: string; displayName: string; email: string; offerings: string[] }[];
}

export type ApiErrorCode =
  | "gate_closed"
  | "bad_passcode"
  | "too_many_attempts"
  | "signed_out"
  | "no_record"
  | "not_found"
  | "nothing_to_issue"
  | "busy"
  | "bad_request"
  | "cross_site"
  | "conflict"
  | "unavailable"
  | "staff_only";

export interface ApiError {
  code: ApiErrorCode;
  message: string;
}
