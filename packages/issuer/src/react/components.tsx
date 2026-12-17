import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { countStates, progressText, type IssuanceState } from "../core/batch.ts";
import type { IssuanceView } from "../core/api.ts";
import type { Category, Department, Field, Offering, OfferingSet } from "../core/definition.ts";
import { Arrow, Chevron, Icon } from "./icons.tsx";
import { useIssue, useIssuer, useIssuerPath, useRecords, useSession, useStaff } from "./context.tsx";

// ---------------- frame ----------------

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
function usePageFocus(key: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (pagesShown++ > 0) ref.current?.focus();
  }, [key]);
  return ref;
}

export function NoticeStrip() {
  const { definition } = useIssuer();
  if (!definition) return null;
  return (
    <div className="issuer-notice" role="note">
      <div className="issuer-wrap">{definition.brand.notice}</div>
    </div>
  );
}

export function Header() {
  const { definition } = useIssuer();
  const { session, signOut } = useSession();
  const { path } = useIssuerPath();
  if (!definition) return null;
  const { brand } = definition;
  return (
    <header className="issuer-header">
      <div className="issuer-wrap issuer-header-row">
        <Link to="/" className="issuer-brand">
          {brand.logo ? <img src={brand.logo.src} alt="" className="issuer-logo" /> : null}
          <span className="issuer-brand-name">{brand.name}</span>
        </Link>
        <div className="issuer-account">
          {session?.person ? (
            <>
              <span className="issuer-person">{session.person.displayName}</span>
              <button type="button" className="issuer-pill issuer-pill-dark" onClick={() => void signOut()}>Sign out</button>
            </>
          ) : definition.sets[0] ? (
            <Link to={`/get/${definition.sets[0].id}`} className="issuer-pill issuer-pill-dark">Sign in</Link>
          ) : null}
        </div>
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
  if (!definition) return null;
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

// ---------------- portal ----------------

export function Hero({ title, children }: { title: string; children?: ReactNode }) {
  const { definition } = useIssuer();
  const ref = usePageFocus("portal");
  const hero = definition?.brand.hero;
  return (
    <section className="issuer-hero" style={hero ? { backgroundImage: `url("${hero.src}")` } : undefined}>
      {hero?.alt ? <span className="issuer-visually-hidden">{hero.alt}</span> : null}
      <div className="issuer-wrap">
        <div className="issuer-hero-panel">
          <h1 ref={ref} tabIndex={-1}>{title}</h1>
          {definition?.brand.tagline ? <p>{definition.brand.tagline}</p> : null}
          {children ? <div className="issuer-hero-actions">{children}</div> : null}
        </div>
      </div>
    </section>
  );
}

/** One category's card: its departments as links, or a plain statement that nothing is offered here. */
export function CategoryCard({ category }: { category: Category }) {
  const { definition } = useIssuer();
  const departments = category.departments
    .map((id) => definition?.departments.find((item) => item.id === id))
    .filter((item): item is Department => Boolean(item));
  const headingId = useId();
  return (
    <section className="issuer-card" aria-labelledby={headingId}>
      <h3 id={headingId}>{category.title}</h3>
      <p className="issuer-card-blurb">{category.blurb}</p>
      {departments.length ? (
        <ul className="issuer-card-links">
          {departments.flatMap((department) =>
            department.offerings.map((id) => {
              const offering = definition?.offerings.find((item) => item.id === id);
              if (!offering) return null;
              return (
                <li key={`${department.id}:${id}`}>
                  <Link to={`/departments/${department.id}`}>
                    Request your {offering.title} <span className="issuer-nowrap">credential<Chevron /></span>
                  </Link>
                </li>
              );
            }),
          )}
        </ul>
      ) : (
        <p className="issuer-card-soon">
          <span className="issuer-tag">Coming soon</span>
          <span className="issuer-visually-hidden">: nothing is available to request here yet.</span>
        </p>
      )}
    </section>
  );
}

export function CategoryGrid({ title = "Explore by Category" }: { title?: string }) {
  const { definition } = useIssuer();
  if (!definition) return null;
  return (
    <section className="issuer-categories" id="categories" aria-labelledby="issuer-categories-title">
      <div className="issuer-wrap">
        <h2 id="issuer-categories-title">{title}</h2>
        <div className="issuer-card-grid">
          {definition.categories.map((category) => <CategoryCard key={category.id} category={category} />)}
        </div>
      </div>
    </section>
  );
}

export function Portal({ title }: { title?: string }) {
  const { definition } = useIssuer();
  if (!definition) return null;
  const set = definition.sets[0];
  return (
    <>
      <Hero title={title ?? definition.brand.name}>
        {set ? <Link to={`/get/${set.id}`} className="issuer-pill issuer-pill-primary">{set.title}<Arrow /></Link> : null}
        <Link to="/#categories" className="issuer-pill issuer-pill-light">Explore categories<Arrow /></Link>
      </Hero>
      <CategoryGrid />
    </>
  );
}

// ---------------- records and issuing ----------------

const STATE_TEXT: Record<IssuanceState, string> = {
  pending: "Waiting for your wallet",
  issued: "Issued",
  failed: "Not issued",
  expired: "Offer expired",
  revoking: "Being revoked",
  revoked: "Revoked",
};

export function StatusBadge({ issuance }: { issuance: IssuanceView | null }) {
  const state = issuance?.state;
  return <span className={`issuer-badge issuer-badge-${state ?? "ready"}`}>{state ? STATE_TEXT[state] : "Ready to issue"}</span>;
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

/** One credential: what it says about the person, and where it stands. */
export function OfferingCard({ offering, children }: { offering: Offering; children?: ReactNode }) {
  const { me, latest } = useRecords();
  const record = me?.records[offering.id];
  const issuance = latest(offering.id);
  const headingId = useId();
  return (
    <article className="issuer-offering" aria-labelledby={headingId}>
      <div className="issuer-offering-head">
        <h3 id={headingId}>{offering.title}</h3>
        {me ? <StatusBadge issuance={issuance} /> : null}
      </div>
      <p className="issuer-offering-summary">{offering.summary}</p>
      {record ? (
        <dl className="issuer-fields">
          {offering.fields.map((field) => (
            <div key={field.key}>
              <dt>{field.label}</dt>
              <dd>{formatValue(field, record[field.key])}</dd>
            </div>
          ))}
        </dl>
      ) : me ? (
        <p className="issuer-muted">We hold no record for this credential.</p>
      ) : null}
      {issuance?.reason && (issuance.state === "failed" || issuance.state === "expired") ? <FailureNote issuance={issuance} /> : null}
      {children}
    </article>
  );
}

function FailureNote({ issuance }: { issuance: IssuanceView }) {
  const { issuer } = useIssuer();
  return (
    <p className="issuer-failure" role="status">
      {issuance.reason}{" "}
      {issuance.failure === "no_wallet" && issuer?.walletUrl ? <a href={issuer.walletUrl}>Set up your wallet first.</a> : null}
    </p>
  );
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** The one-click button for a set or a single offering. Its state comes from the records. */
export function IssueButton({ request, label }: { request: string; label?: string }) {
  const { issue, due, retrying, issuing, error } = useIssue(request);
  const { definition } = useIssuer();
  const total = (definition?.sets.find((set) => set.id === request)?.offerings.length) ?? 1;
  const text = issuing
    ? "Sending…"
    : retrying
      ? "Try again"
      : !due.length
        ? total > 1 ? "All sent to your wallet" : "Sent to your wallet"
        : label ?? (total > 1 ? `Issue all ${WORDS[total] ?? total}` : "Send to my wallet");
  return (
    <div className="issuer-issue">
      <button type="button" className="issuer-pill issuer-pill-primary issuer-pill-large" disabled={issuing || (!due.length && !retrying)} onClick={() => void issue()}>
        {text}
      </button>
      {error ? <p className="issuer-failure" role="alert">{error.message}</p> : null}
    </div>
  );
}

/** "2 of 3 issued", with each credential's state. Announced politely as it changes. */
export function BatchProgress({ offerings }: { offerings: string[] }) {
  const { me } = useRecords();
  const { definition, issuer } = useIssuer();
  if (!me || !definition) return null;
  const items = offerings.map((id) => ({ offering: definition.offerings.find((item) => item.id === id)!, issuance: me.latest[id] ?? null }));
  const started = items.filter((item) => item.issuance);
  if (!started.length) return null;
  const counts = countStates(started.map((item) => item.issuance!.state));
  const all = { ...counts, total: offerings.length };
  return (
    <section className="issuer-progress" aria-labelledby="issuer-progress-title">
      <h2 id="issuer-progress-title" aria-live="polite">{progressText(all)}</h2>
      <div className="issuer-meter" role="progressbar" aria-valuemin={0} aria-valuemax={all.total} aria-valuenow={all.issued} aria-label="Credentials issued">
        <span style={{ width: `${(all.issued / all.total) * 100}%` }} />
      </div>
      <ul className="issuer-progress-list">
        {items.map(({ offering, issuance }) => (
          <li key={offering.id}>
            <span>{offering.title}</span>
            <StatusBadge issuance={issuance} />
          </li>
        ))}
      </ul>
      {counts.pending ? (
        <p className="issuer-muted">Open your wallet to accept each offer. This page updates on its own.</p>
      ) : null}
      {issuer?.walletUrl && counts.issued ? (
        <p><a className="issuer-text-link" href={issuer.walletUrl}>Return to your wallet<Arrow /></a></p>
      ) : null}
    </section>
  );
}

/** The demonstration sign-in. It asks for the wallet's email and nothing else. */
export function SignIn() {
  const { signIn, signingIn, error } = useSession();
  const [email, setEmail] = useState("");
  const inputId = useId();
  const hintId = useId();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void signIn(email);
  };
  return (
    <form className="issuer-signin" onSubmit={onSubmit} aria-labelledby="issuer-signin-title">
      <h2 id="issuer-signin-title">Find your record</h2>
      <p id={hintId}>
        Enter the email address you use for your wallet. This demonstration finds a sample record by email only. It
        never asks for a state account or password.
      </p>
      {error ? <p className="issuer-failure" role="alert">{error.message}</p> : null}
      <label htmlFor={inputId}>Wallet email address</label>
      <input id={inputId} type="email" autoComplete="email" required value={email} aria-describedby={hintId}
        onChange={(event) => setEmail(event.target.value)} />
      <button type="submit" className="issuer-pill issuer-pill-primary" disabled={signingIn}>{signingIn ? "Finding…" : "Find my record"}</button>
    </form>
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

function PageHead({ title, lead, trail }: { title: string; lead: string; trail: { to?: string; label: string }[] }) {
  const ref = usePageFocus(title);
  return (
    <div className="issuer-page-head">
      <div className="issuer-wrap">
        <Breadcrumbs trail={trail} />
        <h1 ref={ref} tabIndex={-1}>{title}</h1>
        <p className="issuer-lead">{lead}</p>
      </div>
    </div>
  );
}

function Delivery() {
  const { session } = useSession();
  if (!session?.person) return null;
  return (
    <p className="issuer-delivery">
      Signed in as <strong>{session.person.displayName}</strong>. Credentials go to the wallet registered to{" "}
      <strong>{session.person.maskedEmail}</strong>.
    </p>
  );
}

/** A set: every credential in it, issued with one click. */
export function SetPage({ set }: { set: OfferingSet }) {
  const { definition } = useIssuer();
  const { session } = useSession();
  if (!definition) return null;
  const offerings = set.offerings.map((id) => definition.offerings.find((item) => item.id === id)!);
  return (
    <>
      <PageHead title={set.title} lead={set.summary} trail={[{ to: "/", label: "Explore" }, { label: set.title }]} />
      <div className="issuer-wrap issuer-page-body">
        {session?.person ? (
          <>
            <Delivery />
            <div className="issuer-offerings">
              {offerings.map((offering) => <OfferingCard key={offering.id} offering={offering} />)}
            </div>
            <div className="issuer-actions">
              <IssueButton request={set.id} />
            </div>
            <BatchProgress offerings={set.offerings} />
          </>
        ) : (
          <SignIn />
        )}
      </div>
    </>
  );
}

/** A department: the credentials it issues, one at a time. */
export function DepartmentPage({ department }: { department: Department }) {
  const { definition } = useIssuer();
  const { session } = useSession();
  if (!definition) return null;
  const category = definition.categories.find((item) => item.departments.includes(department.id));
  const offerings = department.offerings.map((id) => definition.offerings.find((item) => item.id === id)!);
  const set = definition.sets.find((item) => department.offerings.some((id) => item.offerings.includes(id)));
  return (
    <>
      <PageHead
        title={department.name}
        lead={department.blurb}
        trail={[{ to: "/", label: "Explore" }, ...(category ? [{ to: "/#categories", label: category.title }] : []), { label: department.name }]}
      />
      <div className="issuer-wrap issuer-page-body">
        {session?.person ? (
          <>
            <Delivery />
            <div className="issuer-offerings">
              {offerings.map((offering) => (
                <OfferingCard key={offering.id} offering={offering}>
                  <IssueButton request={offering.id} />
                </OfferingCard>
              ))}
            </div>
          </>
        ) : (
          <SignIn />
        )}
        {set && set.offerings.length > 1 ? (
          <aside className="issuer-aside">
            <h2>{set.title}</h2>
            <p>{set.summary}</p>
            <Link to={`/get/${set.id}`} className="issuer-text-link">{set.title}<Arrow /></Link>
          </aside>
        ) : null}
      </div>
    </>
  );
}

// ---------------- staff ----------------

export function StaffConsole() {
  const staff = useStaff();
  const { definition } = useIssuer();
  const [passcode, setPasscode] = useState("");
  const ref = usePageFocus("staff");
  if (!definition) return null;
  const title = (id: string) => definition.offerings.find((item) => item.id === id)?.title ?? id;
  return (
    <>
      <div className="issuer-page-head">
        <div className="issuer-wrap">
          <h1 ref={ref} tabIndex={-1}>Staff console</h1>
          <p className="issuer-lead">Every credential this issuer has sent, with revoke and issue again.</p>
        </div>
      </div>
      <div className="issuer-wrap issuer-page-body">
        {staff.signedIn === false ? (
          <form className="issuer-signin" onSubmit={(event) => { event.preventDefault(); void staff.signIn(passcode); }}>
            <h2>Staff sign-in</h2>
            {staff.errors.staffSignIn ? <p className="issuer-failure" role="alert">{staff.errors.staffSignIn.message}</p> : null}
            <label htmlFor="issuer-staff-passcode">Staff passcode</label>
            <input id="issuer-staff-passcode" type="password" autoComplete="off" required value={passcode} onChange={(event) => setPasscode(event.target.value)} />
            <button type="submit" className="issuer-pill issuer-pill-primary" disabled={Boolean(staff.busy.staffSignIn)}>Sign in</button>
          </form>
        ) : staff.view ? (
          <>
            <div className="issuer-staff-bar">
              <button type="button" className="issuer-pill issuer-pill-light" onClick={() => void staff.refresh()}>Refresh</button>
              <button type="button" className="issuer-pill issuer-pill-dark" onClick={() => void staff.signOut()}>Sign out</button>
            </div>
            <div className="issuer-table-wrap">
              <table className="issuer-table">
                <caption className="issuer-visually-hidden">Issued credentials, newest first</caption>
                <thead>
                  <tr><th scope="col">Person</th><th scope="col">Credential</th><th scope="col">State</th><th scope="col">Updated</th><th scope="col"><span className="issuer-visually-hidden">Actions</span></th></tr>
                </thead>
                <tbody>
                  {staff.view.issuances.length === 0 ? (
                    <tr><td colSpan={5}>Nothing has been issued yet.</td></tr>
                  ) : staff.view.issuances.map((item) => {
                    const busy = Boolean(staff.busy[`staff:${item.id}`]);
                    return (
                      <tr key={item.id}>
                        <td><span className="issuer-strong">{item.person.displayName}</span><br /><span className="issuer-muted">{item.person.email}</span></td>
                        <td>{title(item.offering)}</td>
                        <td><StatusBadge issuance={item} />{item.reason ? <><br /><span className="issuer-muted">{item.reason}</span></> : null}</td>
                        <td><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString("en-US")}</time></td>
                        <td>
                          {item.state === "issued" ? (
                            <button type="button" className="issuer-pill issuer-pill-danger" disabled={busy} onClick={() => void staff.revoke(item.id)}
                              aria-label={`Revoke ${title(item.offering)} for ${item.person.displayName}`}>Revoke</button>
                          ) : item.state === "revoked" || item.state === "failed" || item.state === "expired" ? (
                            <button type="button" className="issuer-pill issuer-pill-light" disabled={busy} onClick={() => void staff.reissue(item.id)}
                              aria-label={`Issue ${title(item.offering)} again for ${item.person.displayName}`}>Issue again</button>
                          ) : null}
                          {staff.errors[`staff:${item.id}`] ? <p className="issuer-failure" role="alert">{staff.errors[`staff:${item.id}`]!.message}</p> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="issuer-muted" role="status">Loading…</p>
        )}
      </div>
    </>
  );
}

// ---------------- routes ----------------

export function NotFound() {
  const ref = usePageFocus("not-found");
  return (
    <div className="issuer-wrap issuer-page-body">
      <h1 ref={ref} tabIndex={-1}>Page not found</h1>
      <p><Link to="/" className="issuer-text-link">Back to Explore<Arrow /></Link></p>
    </div>
  );
}

/**
 * The stock pages: `/`, `/get/:set`, `/departments/:id` and `/staff`, inside the layout. Apps
 * with their own router use the page components directly.
 */
export function IssuerRoutes({ portalTitle }: { portalTitle?: string }) {
  const { definition, error } = useIssuer();
  const { path } = useIssuerPath();
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();
  }, [path]);
  if (error && !definition)
    return <div className="issuer-wrap issuer-page-body" role="alert">{error.message}</div>;
  if (!definition) return <div className="issuer-loading" role="status">Loading…</div>;
  const [, first, second] = path.split("/");
  let page: ReactNode;
  if (path === "/") page = <Portal title={portalTitle} />;
  else if (first === "get" && second) {
    const set = definition.sets.find((item) => item.id === second);
    page = set ? <SetPage set={set} /> : <NotFound />;
  } else if (first === "departments" && second) {
    const department = definition.departments.find((item) => item.id === second);
    page = department ? <DepartmentPage department={department} /> : <NotFound />;
  } else if (path === "/staff") page = <StaffConsole />;
  else page = <NotFound />;
  return <IssuerLayout>{page}</IssuerLayout>;
}
