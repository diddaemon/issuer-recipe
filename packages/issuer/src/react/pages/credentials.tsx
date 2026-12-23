import { useId, type ReactNode } from "react";
import { progressText, type IssuanceState, type IssuanceStep } from "../../core/batch.ts";
import type { IssuanceView } from "../../core/api.ts";
import type { Field, Offering } from "../../core/definition.ts";
import { useIssuer, type IssueFlow } from "../hooks/issuer.ts";
import { isMoving, type CredentialProgress, type IssuePhase } from "../state/issuing.ts";
import { Arrow } from "../ui/icons.tsx";
import { PendingButton, Skeleton, Spinner, StatusLine } from "../ui/loading.tsx";

const STATE_TEXT: Record<IssuanceState, string> = {
  pending: "On its way",
  issued: "Issued",
  failed: "Not issued",
  expired: "Offer expired",
  revoking: "Being revoked",
  revoked: "Revoked",
};

/** What the issuer is doing for a pending credential, in the order it happens. */
const STEP_TEXT: Record<IssuanceStep, string> = {
  queued: "Waiting to start",
  finding_wallet: "Finding your wallet",
  submitting: "Sending the request",
  delivering: "Being prepared and offered to your wallet",
};

const WAIT_TEXT = "This can take a minute or two. Keep this page open; it updates on its own.";

function badgeText(issuance: IssuanceView | null): string {
  if (!issuance) return "Ready to issue";
  const beforeDiddaemon = issuance.state === "pending" && issuance.step !== "delivering";
  if (beforeDiddaemon) return "Sending";
  return STATE_TEXT[issuance.state];
}

/** Where one credential stands. A state that is still changing turns a spinner beside its name. */
export function StatusBadge({ issuance }: { issuance: IssuanceView | null }) {
  return (
    <span className={`issuer-badge issuer-badge-${issuance?.state ?? "ready"}`}>
      {issuance && isMoving(issuance) ? <Spinner /> : null}
      {badgeText(issuance)}
    </span>
  );
}

function formatValue(field: Field, value: string | undefined): string {
  if (!value) return "Not on record";
  switch (field.format) {
    case "money": {
      const amount = Number(value);
      return Number.isFinite(amount) ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) : value;
    }
    case "date": {
      const date = new Date(`${value}T00:00:00`);
      return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    }
    case "masked":
      return value.length > 4 ? `${"•".repeat(Math.min(value.length - 4, 8))}${value.slice(-4)}` : value;
    default:
      return value;
  }
}

/** The card every credential is shown in, loaded or not, so the two take the same room. */
function OfferingFrame({ offering, badge, fields, children }: { offering: Offering; badge: ReactNode; fields: ReactNode; children?: ReactNode }) {
  const headingId = useId();
  return (
    <article className="issuer-offering" aria-labelledby={headingId}>
      <div className="issuer-offering-head">
        <h3 id={headingId}>{offering.title}</h3>
        {badge}
      </div>
      <p className="issuer-offering-summary">{offering.summary}</p>
      {fields}
      {children}
    </article>
  );
}

function FailureNote({ issuance }: { issuance: IssuanceView }) {
  const { issuer } = useIssuer();
  return (
    <p className="issuer-failure" role="status">
      {issuance.reason}{" "}
      {issuance.failure === "no_wallet" && issuer.walletUrl ? <a href={issuer.walletUrl}>Set up your wallet first.</a> : null}
    </p>
  );
}

const hasFailureNote = (issuance: IssuanceView | null): issuance is IssuanceView =>
  issuance !== null && issuance.reason !== null && (issuance.state === "failed" || issuance.state === "expired");

/** One credential: what it says about the person, and where it stands. */
export function OfferingCard({ credential, children }: { credential: CredentialProgress; children?: ReactNode }) {
  const { offering, record, issuance } = credential;
  const fields = record ? (
    <dl className="issuer-fields">
      {offering.fields.map((field) => (
        <div key={field.key}>
          <dt>{field.label}</dt>
          <dd>{formatValue(field, record[field.key])}</dd>
        </div>
      ))}
    </dl>
  ) : (
    <p className="issuer-muted">We hold no record for this credential.</p>
  );
  return (
    <OfferingFrame offering={offering} badge={<StatusBadge issuance={issuance} />} fields={fields}>
      {hasFailureNote(issuance) ? <FailureNote issuance={issuance} /> : null}
      {children}
    </OfferingFrame>
  );
}

/** A credential whose record has not loaded: its title and summary are known, its values are not. */
export function OfferingCardSkeleton({ offering, children }: { offering: Offering; children?: ReactNode }) {
  const fields = (
    <dl className="issuer-fields">
      {offering.fields.map((field) => (
        <div key={field.key}>
          <dt>{field.label}</dt>
          <dd><Skeleton width="80%" /></dd>
        </div>
      ))}
    </dl>
  );
  return (
    <OfferingFrame offering={offering} badge={<Skeleton className="issuer-skeleton-badge" />} fields={fields}>
      {children}
    </OfferingFrame>
  );
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function issueLabel(phase: IssuePhase, total: number, label: string | undefined): string {
  const many = total > 1;
  if (phase === "retry") return "Try again";
  if (phase === "done") return many ? "All sent to your wallet" : "Sent to your wallet";
  return label ?? (many ? `Issue all ${WORDS[total] ?? total}` : "Send to my wallet");
}

/** What to say under the button while it works: the step of a single credential, and how long to expect. */
function sendingMessage(flow: IssueFlow): string | null {
  if (flow.phase !== "sending") return null;
  const only = flow.credentials.length === 1 ? flow.credentials[0]!.issuance : null;
  return only?.step ? `${STEP_TEXT[only.step]}. ${WAIT_TEXT}` : WAIT_TEXT;
}

/** The one-click button for a set or a single offering, and the line that says how it is going. */
export function IssueButton({ flow, label }: { flow: IssueFlow; label?: string }) {
  return (
    <div className="issuer-issue">
      <PendingButton
        className="issuer-pill issuer-pill-primary issuer-pill-large"
        pending={flow.phase === "sending"}
        pendingLabel="Sending…"
        disabled={flow.phase === "done"}
        onClick={flow.start}
      >
        {issueLabel(flow.phase, flow.credentials.length, label)}
      </PendingButton>
      <StatusLine reserve message={sendingMessage(flow)} error={flow.error} />
    </div>
  );
}

/** The button's place while the records load. */
export function IssueButtonSkeleton() {
  return (
    <div className="issuer-issue">
      <Skeleton className="issuer-skeleton-button" />
      <StatusLine reserve />
    </div>
  );
}

/** "2 of 3 issued", with each credential's state and step. The count is announced politely as it changes. */
export function BatchProgress({ flow }: { flow: IssueFlow }) {
  const { issuer } = useIssuer();
  const { credentials, counts } = flow;
  const started = credentials.some((credential) => credential.issuance !== null);
  if (!started) return null;
  return (
    <section className="issuer-progress" aria-labelledby="issuer-progress-title">
      <h2 id="issuer-progress-title" aria-live="polite">{progressText(counts)}</h2>
      <div className="issuer-meter" role="progressbar" aria-valuemin={0} aria-valuemax={counts.total} aria-valuenow={counts.issued} aria-label="Credentials issued">
        <span style={{ width: `${(counts.issued / counts.total) * 100}%` }} />
      </div>
      <ul className="issuer-progress-list">
        {credentials.map(({ offering, issuance }) => (
          <li key={offering.id}>
            <span className="issuer-progress-name">{offering.title}</span>
            <span className="issuer-progress-step issuer-muted">{issuance?.step ? STEP_TEXT[issuance.step] : null}</span>
            <StatusBadge issuance={issuance} />
          </li>
        ))}
      </ul>
      {counts.pending ? (
        <p className="issuer-muted">Open your wallet to accept each offer. This page updates on its own.</p>
      ) : null}
      {issuer.walletUrl && counts.issued ? (
        <p><a className="issuer-text-link" href={issuer.walletUrl}>Return to your wallet<Arrow /></a></p>
      ) : null}
    </section>
  );
}
