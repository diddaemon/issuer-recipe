import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useIssuer, useIssuerPath, useSession, useSignOut } from "../hooks/issuer.ts";
import { LoadingRegion, PendingButton, Skeleton, useFocusHolder } from "../ui/loading.tsx";

/** A link inside the issuer's pages that moves without reloading. */
export function Link({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string; "aria-current"?: "page" }) {
  const { href, go } = useIssuerPath();
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(to);
  };
  return (
    <a href={href(to)} onClick={onClick} className={className} {...rest}>
      {children}
    </a>
  );
}

/** Pages shown since load; the first keeps the browser's own focus. */
let pagesShown = 0;

/**
 * Moves focus to the page's heading when a page appears after navigation, for keyboard and
 * screen reader users. The page loaded first keeps the browser's focus.
 */
export function usePageFocus(key: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (pagesShown++ > 0) ref.current?.focus();
  }, [key]);
  return ref;
}

export function NoticeStrip() {
  const { definition } = useIssuer();
  return (
    <div className="issuer-notice" role="note">
      <div className="issuer-wrap">{definition.brand.notice}</div>
    </div>
  );
}

function Account() {
  const { definition } = useIssuer();
  const { person } = useSession();
  const signOut = useSignOut();
  const focus = useFocusHolder<HTMLDivElement>();
  const firstSet = definition.sets[0];
  return (
    <div className="issuer-account" {...focus}>
      {signOut.error ? <span className="issuer-failure" role="alert">{signOut.error.message}</span> : null}
      {person ? (
        <>
          <span className="issuer-person">{person.displayName}</span>
          <PendingButton className="issuer-pill issuer-pill-dark" pending={signOut.pending} pendingLabel="Signing out…" onClick={signOut.run}>
            Sign out
          </PendingButton>
        </>
      ) : firstSet ? (
        <Link to={`/get/${firstSet.id}`} className="issuer-pill issuer-pill-dark">Sign in</Link>
      ) : null}
    </div>
  );
}

export function Header() {
  const { definition } = useIssuer();
  const { path } = useIssuerPath();
  const { brand } = definition;
  return (
    <header className="issuer-header">
      <div className="issuer-wrap issuer-header-row">
        <Link to="/" className="issuer-brand">
          {brand.logo ? <img src={brand.logo.src} alt="" className="issuer-logo" /> : null}
          <span className="issuer-brand-name">{brand.name}</span>
        </Link>
        <Account />
      </div>
      <nav className="issuer-subnav" aria-label="Main">
        <div className="issuer-wrap">
          <Link to="/" className="issuer-subnav-link" aria-current={path === "/" ? "page" : undefined}>Explore</Link>
          <Link to="/#categories" className="issuer-subnav-link">Categories</Link>
        </div>
      </nav>
    </header>
  );
}

export function Footer() {
  const { definition } = useIssuer();
  const { brand } = definition;
  return (
    <footer className="issuer-footer">
      <div className="issuer-wrap issuer-footer-grid">
        <div>
          <p className="issuer-footer-name">{brand.name}</p>
          {brand.tagline ? <p>{brand.tagline}</p> : null}
        </div>
        <nav aria-label="Footer">
          <p className="issuer-footer-heading">Main menu</p>
          <ul>
            <li><Link to="/">Explore</Link></li>
            {definition.sets.map((set) => <li key={set.id}><Link to={`/get/${set.id}`}>{set.title}</Link></li>)}
            <li><Link to="/staff">Staff console</Link></li>
          </ul>
        </nav>
      </div>
      <div className="issuer-wrap issuer-footer-base">
        <p>{brand.footer ?? brand.notice}</p>
      </div>
    </footer>
  );
}

/** The whole page: notice strip, header, the page, footer. */
export function IssuerLayout({ children }: { children: ReactNode }) {
  return (
    <div className="issuer-root">
      <a className="issuer-skip" href="#issuer-main">Skip to main content</a>
      <NoticeStrip />
      <Header />
      <main id="issuer-main" className="issuer-main" tabIndex={-1}>{children}</main>
      <Footer />
    </div>
  );
}

/**
 * The page before the issuer's definition has loaded: the layout's own shape, in neutral colors
 * since the theme comes with the definition.
 */
export function ShellSkeleton() {
  return (
    <div className="issuer-root issuer-shell-skeleton">
      <LoadingRegion label="Loading…" className="issuer-shell-region">
        <div className="issuer-shell-notice" />
        <div className="issuer-shell-header">
          <div className="issuer-wrap"><Skeleton width="12rem" height="1.75rem" /></div>
        </div>
        <div className="issuer-shell-subnav" />
        <div className="issuer-wrap issuer-shell-body">
          <Skeleton width="60%" height="2.25rem" />
          <Skeleton width="85%" height="1rem" />
          <Skeleton width="70%" height="1rem" />
        </div>
      </LoadingRegion>
    </div>
  );
}

function Breadcrumbs({ trail }: { trail: { to?: string; label: string }[] }) {
  return (
    <nav className="issuer-breadcrumbs" aria-label="Breadcrumb">
      <ol>
        {trail.map((item, index) => (
          <li key={index}>
            {item.to ? <Link to={item.to}>{item.label}</Link> : <span aria-current="page">{item.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHead({ title, lead, trail }: { title: string; lead: string; trail?: { to?: string; label: string }[] }) {
  const ref = usePageFocus(title);
  return (
    <div className="issuer-page-head">
      <div className="issuer-wrap">
        {trail ? <Breadcrumbs trail={trail} /> : null}
        <h1 ref={ref} tabIndex={-1}>{title}</h1>
        <p className="issuer-lead">{lead}</p>
      </div>
    </div>
  );
}

/** A page's content under its head. It takes focus when the control that had it goes away. */
export function PageBody({ children }: { children: ReactNode }) {
  const focus = useFocusHolder<HTMLDivElement>();
  return <div className="issuer-wrap issuer-page-body" {...focus}>{children}</div>;
}
