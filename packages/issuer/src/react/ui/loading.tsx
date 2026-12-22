import { Component, Suspense, useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { useSlow } from "../hooks/async.ts";

/*
 * The loading primitives. Every wait in the issuer's pages is shown with one of these, and none of
 * them knows what is loading: they take text and flags, never a store or a request.
 *
 *   Spinner        something is happening, beside text that says what
 *   Skeleton       the shape of content that has not arrived
 *   LoadingRegion  a placeholder for a whole region, announced once, with a notice when it is slow
 *   PendingButton  a button that shows its action is running and takes no second click
 *   StatusLine     the line under an action: what is happening, or why it failed
 *   AsyncBoundary  Suspense and an error boundary with "Try again", around anything that loads
 */

/** A turning ring. Decorative: the text beside it says what is happening. */
export function Spinner() {
  return <span className="issuer-spinner" aria-hidden="true" />;
}

/** A grey bar the size of the text or control it stands for. */
export function Skeleton({ width, height, className }: { width?: string; height?: string; className?: string }) {
  const style: CSSProperties = { width, height };
  return <span className={`issuer-skeleton${className ? ` ${className}` : ""}`} style={style} aria-hidden="true" />;
}

const SLOW_TEXT = "This is taking longer than usual. Still working.";

/**
 * Stands in for a region whose content is loading. `label` is announced politely once; the
 * children are its skeleton, shaped like what will replace it so nothing moves when it does.
 * After a few seconds it says the wait is a slow one.
 */
export function LoadingRegion({ label, children, className }: { label: string; children?: ReactNode; className?: string }) {
  const slow = useSlow(true);
  return (
    <div className={`issuer-loading-region${className ? ` ${className}` : ""}`}>
      <div aria-busy="true">{children}</div>
      <p className={slow ? "issuer-slow" : "issuer-visually-hidden"} role="status">
        {slow ? <Spinner /> : null}
        {slow ? `${label} ${SLOW_TEXT}` : label}
      </p>
    </div>
  );
}

export interface PendingButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The action is running. */
  pending: boolean;
  /** What the button says while it runs, such as "Sending…". */
  pendingLabel: string;
}

/**
 * A button for an action that takes time. While pending it shows a spinner and `pendingLabel` and
 * ignores clicks. It is marked `aria-disabled`, not `disabled`, so keyboard focus stays on it, and
 * it keeps the width of its wider label, so nothing beside it moves.
 */
export function PendingButton({ pending, pendingLabel, disabled, onClick, className, children, type = "button", ...rest }: PendingButtonProps) {
  const inert = pending || disabled === true;
  const guarded = (event: MouseEvent<HTMLButtonElement>) => {
    if (inert) event.preventDefault();
    else onClick?.(event);
  };
  return (
    <button {...rest} type={type} className={className} aria-disabled={inert ? true : undefined} onClick={guarded}>
      <span className="issuer-swap">
        <span className="issuer-swap-item" data-shown={!pending}>{children}</span>
        <span className="issuer-swap-item" data-shown={pending}><Spinner />{pendingLabel}</span>
      </span>
    </button>
  );
}

/**
 * The line that goes with an action. `message` is announced politely as it changes; an error is
 * announced at once. With `reserve` it keeps one line of height when empty, so text arriving
 * moves nothing; without, the message is for screen readers only and only an error takes room.
 */
export function StatusLine({ message, error, reserve = false }: { message?: string | null; error?: { message: string } | null; reserve?: boolean }) {
  const quiet = error ? null : message ?? null;
  return (
    <div className={reserve ? "issuer-status-line issuer-status-reserved" : "issuer-status-line"}>
      <p className={reserve ? "issuer-muted" : "issuer-visually-hidden"} role="status">{quiet}</p>
      {error ? <p className="issuer-failure" role="alert">{error.message}</p> : null}
    </div>
  );
}

/** A notice that what is shown may be out of date because the last re-read failed. */
export function StaleNotice({ stale }: { stale: { message: string } | null }) {
  return (
    <p className="issuer-stale" role="status">
      {stale ? "We could not check for updates. This is the last state we read; we will keep trying." : null}
    </p>
  );
}

/**
 * Keeps keyboard focus when the control that had it goes away, as a button does once its action
 * is done: focus moves to the element these props are spread on instead of falling to the page.
 */
export function useFocusHolder<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const held = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    const dropped = active === null || active === document.body;
    if (held.current && dropped) ref.current?.focus({ preventScroll: true });
  });
  return {
    ref,
    tabIndex: -1,
    onFocus: () => { held.current = true; },
    // Focus that moves to another element was given away; focus that just vanishes was dropped.
    onBlur: (event: FocusEvent) => { if (event.relatedTarget !== null) held.current = false; },
  };
}

/** What an error boundary can ask of an error: a retry, if it has one. */
interface Retryable {
  retry(): void;
}
const isRetryable = (error: unknown): error is Retryable =>
  typeof error === "object" && error !== null && typeof (error as Partial<Retryable>).retry === "function";

interface BoundaryProps {
  /** What failed, for the message: "your records". */
  what: string;
  children: ReactNode;
}

/** Shows a load that failed, with "Try again". Focus moves to the region when the retry starts. */
class LoadErrorBoundary extends Component<BoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: null };
  #region: HTMLDivElement | null = null;

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  #retry = () => {
    const { error } = this.state;
    if (isRetryable(error)) error.retry();
    this.setState({ error: null });
    this.#region?.focus();
  };

  override render() {
    const { error } = this.state;
    const failed = error !== null;
    const message = error instanceof Error && isRetryable(error) ? error.message : "Something went wrong on this page.";
    return (
      <div className="issuer-boundary" tabIndex={-1} ref={(node) => { this.#region = node; }}>
        {failed ? (
          <div className="issuer-load-error" role="alert">
            <p className="issuer-failure">We could not load {this.props.what}. {message}</p>
            <button type="button" className="issuer-pill issuer-pill-light" onClick={this.#retry}>Try again</button>
          </div>
        ) : this.props.children}
      </div>
    );
  }
}

/**
 * Wraps anything that loads: `fallback` shows while it does (React's Suspense), and a failed load
 * shows its message with "Try again".
 */
export function AsyncBoundary({ fallback, what, children }: { fallback: ReactNode; what: string; children: ReactNode }) {
  return (
    <LoadErrorBoundary what={what}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </LoadErrorBoundary>
  );
}
