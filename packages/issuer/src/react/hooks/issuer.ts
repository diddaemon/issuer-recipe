import { useActionState, useOptimistic } from "react";
import type { BatchCounts } from "../../core/batch.ts";
import type { MeView, PersonView, PublicIssuer, StaffIssuanceView, StaffView } from "../../core/api.ts";
import type { IssuerDefinition } from "../../core/definition.ts";
import { asFailure, type ApiFailure } from "../data/api.ts";
import {
  credentialsOf,
  isDue,
  issuePhase,
  progressCounts,
  withQueued,
  type CredentialProgress,
  type IssuePhase,
} from "../state/issuing.ts";
import { useCommand, useResource, useResourceSnapshot, type Command } from "./async.ts";
import { useIssuerContext } from "./context.tsx";
import { navigate, useLocationPath } from "./router.ts";

/**
 * The issuer's public definition and AID. Suspends until it has loaded, with the session beside
 * it, so the two reads every page needs go out together.
 */
export function useIssuer(): { issuer: PublicIssuer; definition: IssuerDefinition } {
  const { store } = useIssuerContext();
  store.preload();
  const issuer = useResource(store.issuer);
  return { issuer, definition: issuer.definition };
}

/** Who is signed in, if anyone. Suspends until the session has loaded. */
export function useSession(): { person: PersonView | null } {
  const { store } = useIssuerContext();
  store.preload();
  return { person: useResource(store.session).person };
}

/** A form's action, whether it is running, and why it last failed. */
export interface FormAction {
  /** Pass to `<form action>`. */
  action: (form: FormData) => void;
  pending: boolean;
  error: ApiFailure | null;
}

/**
 * The demonstration sign-in: by the email of the person's wallet, nothing else. The form field is
 * named `email`; `email` here is what was last submitted, to show again after a refusal.
 */
export function useSignIn(): FormAction & { email: string } {
  const { store } = useIssuerContext();
  const [state, action, pending] = useActionState(
    async (_before: { email: string; error: ApiFailure | null }, form: FormData) => {
      const email = String(form.get("email") ?? "").trim();
      try {
        await store.signIn(email);
        return { email, error: null };
      } catch (thrown) {
        return { email, error: asFailure(thrown) };
      }
    },
    { email: "", error: null },
  );
  // The last refusal is about the last attempt, not the one now running.
  return { action, pending, email: state.email, error: pending ? null : state.error };
}

export function useSignOut(): Command<[]> {
  const { store } = useIssuerContext();
  return useCommand(store.signOut);
}

/**
 * The signed-in person's records and the latest issuance of each offering. Suspends until they
 * have loaded. `stale` is set when the last re-read failed and these are the ones before it.
 */
export function useRecords(): { me: MeView; stale: ApiFailure | null } {
  const { store } = useIssuerContext();
  const me = useResource(store.me);
  const snapshot = useResourceSnapshot(store.me);
  return { me, stale: snapshot.status === "ready" ? snapshot.refreshError : null };
}

/** Issuing a set or one offering: each credential's progress, and the one button's state. */
export interface IssueFlow {
  credentials: CredentialProgress[];
  /** Over every credential of the request: "2 of 3 issued". */
  counts: BatchCounts;
  phase: IssuePhase;
  /** Issue what is due and retry what failed. */
  start(): void;
  error: ApiFailure | null;
}

/**
 * Everything a page needs to issue a set or one offering. From the click until the server's own
 * answer arrives, the credentials being sent show as queued (React's `useOptimistic`), so the
 * progress appears at once and reverts by itself if the request is refused.
 */
export function useIssue(request: string): IssueFlow {
  const { store } = useIssuerContext();
  const { definition } = useIssuer();
  const { me } = useRecords();
  const [latest, showQueued] = useOptimistic(me.latest, withQueued);
  const credentials = credentialsOf(definition, { records: me.records, latest }, request);
  const send = useCommand(async () => {
    showQueued(credentials.filter(isDue).map((credential) => credential.offering.id));
    await store.issue(request);
  });
  return {
    credentials,
    counts: progressCounts(credentials),
    phase: issuePhase(credentials, send.pending),
    start: send.run,
    error: send.error,
  };
}

/** Whether staff are signed in. Suspends until that is known. */
export function useStaffSession(): { signedIn: boolean } {
  const { store } = useIssuerContext();
  return { signedIn: useResource(store.staffSession) };
}

/** The staff passcode form's action. The form field is named `passcode`; it is never kept. */
export function useStaffSignIn(): FormAction {
  const { store } = useIssuerContext();
  const [error, action, pending] = useActionState(async (_before: ApiFailure | null, form: FormData) => {
    try {
      await store.staffSignIn(String(form.get("passcode") ?? ""));
      return null;
    } catch (thrown) {
      return asFailure(thrown);
    }
  }, null);
  return { action, pending, error: pending ? null : error };
}

export function useStaffSignOut(): Command<[]> {
  const { store } = useIssuerContext();
  return useCommand(store.staffSignOut);
}

const asRevoking = (issuances: StaffIssuanceView[], id: string): StaffIssuanceView[] =>
  issuances.map((item) => (item.id === id ? { ...item, state: "revoking" } : item));

/** The staff console's list. */
export interface StaffIssuances {
  view: StaffView;
  /** Set when the last re-read failed and this is the list before it. */
  stale: ApiFailure | null;
  refresh: Command<[]>;
  /** Show one issuance as being revoked for as long as the command calling this runs. */
  showRevoking(id: string): void;
}

/**
 * Every issuance, for staff. Suspends until the list has loaded. A revoke shows as "being
 * revoked" from the click, for as long as the request runs (React's `useOptimistic`).
 */
export function useStaffIssuances(): StaffIssuances {
  const { store } = useIssuerContext();
  const loaded = useResource(store.staffIssuances);
  const snapshot = useResourceSnapshot(store.staffIssuances);
  const [issuances, showRevoking] = useOptimistic(loaded.issuances, asRevoking);
  const refresh = useCommand(store.staffIssuances.refresh);
  return {
    view: { ...loaded, issuances },
    stale: snapshot.status === "ready" ? snapshot.refreshError : null,
    refresh,
    showRevoking,
  };
}

/** Revoke and issue again for one row. `showRevoking` comes from {@link useStaffIssuances}. */
export function useStaffRow(id: string, showRevoking: (id: string) => void): { revoke: Command<[]>; reissue: Command<[]> } {
  const { store } = useIssuerContext();
  const revoke = useCommand(async () => {
    showRevoking(id);
    await store.revoke(id);
  });
  const reissue = useCommand(() => store.reissue(id));
  return { revoke, reissue };
}

/** The current path inside the issuer's pages, and a way to move. */
export function useIssuerPath(): { path: string; href(to: string): string; go(to: string): void } {
  const { basePath } = useIssuerContext();
  const full = useLocationPath();
  const path = full.startsWith(basePath) ? full.slice(basePath.length) || "/" : full;
  return { path, href: (to) => `${basePath}${to}`, go: (to) => navigate(`${basePath}${to}`) };
}
