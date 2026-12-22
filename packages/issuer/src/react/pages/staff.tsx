import type { FormEvent } from "react";
import { RETRYABLE_STATES } from "../../core/batch.ts";
import type { StaffIssuanceView } from "../../core/api.ts";
import { useIssuer, useStaffIssuances, useStaffRow, useStaffSession, useStaffSignIn, useStaffSignOut } from "../hooks/issuer.ts";
import { AsyncBoundary, LoadingRegion, PendingButton, Skeleton, StaleNotice, StatusLine, useFocusHolder } from "../ui/loading.tsx";
import { StatusBadge } from "./credentials.tsx";
import { PageBody, PageHead } from "./frame.tsx";

function StaffSignIn() {
  const signIn = useStaffSignIn();
  const ignoreWhilePending = (event: FormEvent) => {
    if (signIn.pending) event.preventDefault();
  };
  return (
    <form className="issuer-signin" action={signIn.action} onSubmit={ignoreWhilePending}>
      <h2>Staff sign-in</h2>
      <label htmlFor="issuer-staff-passcode">Staff passcode</label>
      <input id="issuer-staff-passcode" name="passcode" type="password" autoComplete="off" required readOnly={signIn.pending} />
      <PendingButton type="submit" className="issuer-pill issuer-pill-primary" pending={signIn.pending} pendingLabel="Signing in…">
        Sign in
      </PendingButton>
      <StatusLine reserve message={signIn.pending ? "Checking the passcode…" : null} error={signIn.error} />
    </form>
  );
}

const COLUMNS = (
  <thead>
    <tr>
      <th scope="col">Person</th>
      <th scope="col">Credential</th>
      <th scope="col">State</th>
      <th scope="col">Updated</th>
      <th scope="col"><span className="issuer-visually-hidden">Actions</span></th>
    </tr>
  </thead>
);

const SKELETON_ROWS = [0, 1, 2];

/** The staff table's shape while the list loads. */
function StaffTableSkeleton() {
  return (
    <>
      <div className="issuer-staff-bar">
        <Skeleton className="issuer-skeleton-pill" />
        <Skeleton className="issuer-skeleton-pill" />
      </div>
      <div className="issuer-table-wrap">
        <table className="issuer-table">
          {COLUMNS}
          <tbody>
            {SKELETON_ROWS.map((row) => (
              <tr key={row}>
                <td><Skeleton width="9rem" /><br /><Skeleton width="12rem" /></td>
                <td><Skeleton width="7rem" /></td>
                <td><Skeleton className="issuer-skeleton-badge" /></td>
                <td><Skeleton width="9rem" /></td>
                <td><Skeleton className="issuer-skeleton-pill" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** One issuance and what staff can do with it. Each row runs its own action and shows its own wait. */
function StaffRow({ item, title, showRevoking }: { item: StaffIssuanceView; title: string; showRevoking(id: string): void }) {
  const { revoke, reissue } = useStaffRow(item.id, showRevoking);
  const focus = useFocusHolder<HTMLTableCellElement>();
  const who = item.person.displayName;
  // The button stays for as long as its own action runs, so focus has somewhere to be.
  const offersRevoke = item.state === "issued" || revoke.pending;
  const offersReissue = item.state === "revoked" || RETRYABLE_STATES.has(item.state) || reissue.pending;
  return (
    <tr>
      <td><span className="issuer-strong">{who}</span><br /><span className="issuer-muted">{item.person.email}</span></td>
      <td>{title}</td>
      <td><StatusBadge issuance={item} />{item.reason ? <><br /><span className="issuer-muted">{item.reason}</span></> : null}</td>
      <td><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString("en-US")}</time></td>
      <td className="issuer-row-actions" {...focus}>
        {offersRevoke ? (
          <PendingButton className="issuer-pill issuer-pill-danger" pending={revoke.pending} pendingLabel="Revoking…" onClick={revoke.run}
            aria-label={revoke.pending ? undefined : `Revoke ${title} for ${who}`}>Revoke</PendingButton>
        ) : offersReissue ? (
          <PendingButton className="issuer-pill issuer-pill-light" pending={reissue.pending} pendingLabel="Issuing…" onClick={reissue.run}
            aria-label={reissue.pending ? undefined : `Issue ${title} again for ${who}`}>Issue again</PendingButton>
        ) : null}
        <StatusLine
          message={revoke.pending ? `Revoking ${title} for ${who}…` : reissue.pending ? `Issuing ${title} again for ${who}…` : null}
          error={revoke.error ?? reissue.error}
        />
      </td>
    </tr>
  );
}

function StaffIssuancesTable() {
  const { definition } = useIssuer();
  const { view, stale, refresh, showRevoking } = useStaffIssuances();
  const signOut = useStaffSignOut();
  const titleOf = (id: string) => definition.offerings.find((item) => item.id === id)?.title ?? id;
  return (
    <>
      <div className="issuer-staff-bar">
        <PendingButton className="issuer-pill issuer-pill-light" pending={refresh.pending} pendingLabel="Refreshing…" onClick={refresh.run}>Refresh</PendingButton>
        <PendingButton className="issuer-pill issuer-pill-dark" pending={signOut.pending} pendingLabel="Signing out…" onClick={signOut.run}>Sign out</PendingButton>
      </div>
      <StatusLine message={refresh.pending ? "Refreshing the list…" : null} error={refresh.error ?? signOut.error} />
      <StaleNotice stale={stale} />
      <div className="issuer-table-wrap">
        <table className="issuer-table" aria-busy={refresh.pending}>
          <caption className="issuer-visually-hidden">Issued credentials, newest first</caption>
          {COLUMNS}
          <tbody>
            {view.issuances.length === 0 ? (
              <tr><td colSpan={5}>Nothing has been issued yet.</td></tr>
            ) : view.issuances.map((item) => (
              <StaffRow key={item.id} item={item} title={titleOf(item.offering)} showRevoking={showRevoking} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function StaffDesk() {
  const { signedIn } = useStaffSession();
  if (!signedIn) return <StaffSignIn />;
  return (
    <AsyncBoundary what="the issued credentials" fallback={<LoadingRegion label="Loading the issued credentials…"><StaffTableSkeleton /></LoadingRegion>}>
      <StaffIssuancesTable />
    </AsyncBoundary>
  );
}

/** The staff console: every issuance, with revoke and issue again, behind the staff passcode. */
export function StaffConsole() {
  return (
    <>
      <PageHead title="Staff console" lead="Every credential this issuer has sent, with revoke and issue again." />
      <PageBody>
        <AsyncBoundary what="the staff console" fallback={<LoadingRegion label="Checking your staff sign-in…"><StaffTableSkeleton /></LoadingRegion>}>
          <StaffDesk />
        </AsyncBoundary>
      </PageBody>
    </>
  );
}
