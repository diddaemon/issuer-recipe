import type { BatchView, IssuanceView, MeView, PublicIssuer, SessionView, StaffView } from "../../core/api.ts";
import { apiCall } from "./api.ts";

/**
 * The issuer's HTTP API as the browser uses it: one function per route, no state. Everything
 * above this layer depends on this interface, never on `fetch` or a path.
 */
export interface IssuerApi {
  issuer(): Promise<PublicIssuer>;
  session(): Promise<SessionView>;
  signIn(email: string): Promise<SessionView>;
  signOut(): Promise<SessionView>;
  me(): Promise<MeView>;
  createBatch(request: string, idempotencyKey: string): Promise<BatchView>;
  retryBatch(id: string): Promise<BatchView>;
  staffSession(): Promise<{ staff: boolean }>;
  staffSignIn(passcode: string): Promise<{ staff: boolean }>;
  staffSignOut(): Promise<{ staff: boolean }>;
  staffIssuances(): Promise<StaffView>;
  revoke(id: string): Promise<IssuanceView>;
  reissue(id: string): Promise<BatchView>;
  issueTo(person: string, offering: string, idempotencyKey: string): Promise<BatchView>;
}

/** The API at `base`, such as `/api` or `/issuer/api`, on this origin. */
export function createIssuerApi(base: string): IssuerApi {
  const root = base.replace(/\/+$/, "");
  const call = <T>(method: string, path: string, body?: unknown) => apiCall<T>(root, method, path, body);
  const segment = encodeURIComponent;
  return {
    issuer: () => call("GET", "/issuer"),
    session: () => call("GET", "/session"),
    signIn: (email) => call("POST", "/session", { email }),
    signOut: () => call("DELETE", "/session"),
    me: () => call("GET", "/me"),
    createBatch: (request, idempotencyKey) => call("POST", "/batches", { request, idempotencyKey }),
    retryBatch: (id) => call("POST", `/batches/${segment(id)}/retry`, {}),
    staffSession: () => call("GET", "/staff/session"),
    staffSignIn: (passcode) => call("POST", "/staff/session", { passcode }),
    staffSignOut: () => call("DELETE", "/staff/session"),
    staffIssuances: () => call("GET", "/staff/issuances"),
    revoke: (id) => call("POST", `/staff/issuances/${segment(id)}/revoke`, {}),
    reissue: (id) => call("POST", `/staff/issuances/${segment(id)}/reissue`, {}),
    issueTo: (person, offering, idempotencyKey) => call("POST", "/staff/issuances", { person, offering, idempotencyKey }),
  };
}
