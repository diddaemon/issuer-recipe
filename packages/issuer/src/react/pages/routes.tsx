import { useEffect, type ReactNode } from "react";
import { useIssuer, useIssuerPath } from "../hooks/issuer.ts";
import { Arrow } from "../ui/icons.tsx";
import { AsyncBoundary } from "../ui/loading.tsx";
import { IssuerLayout, Link, ShellSkeleton, usePageFocus } from "./frame.tsx";
import { DepartmentPage, SetPage } from "./issuing.tsx";
import { Portal } from "./portal.tsx";
import { StaffConsole } from "./staff.tsx";

export function NotFound() {
  const ref = usePageFocus("not-found");
  return (
    <div className="issuer-wrap issuer-page-body">
      <h1 ref={ref} tabIndex={-1}>Page not found</h1>
      <p><Link to="/" className="issuer-text-link">Back to Explore<Arrow /></Link></p>
    </div>
  );
}

function RoutedPage({ portalTitle }: { portalTitle?: string }) {
  const { definition } = useIssuer();
  const { path } = useIssuerPath();
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();
  }, [path]);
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

/**
 * The stock pages: `/`, `/get/:set`, `/departments/:id` and `/staff`, inside the layout. Until the
 * issuer's definition and the session have loaded it shows the layout's skeleton; if they cannot
 * be loaded, the reason and "Try again". Apps with their own router use the page components
 * directly, inside their own `<AsyncBoundary>` or `<Suspense>`.
 */
export function IssuerRoutes({ portalTitle }: { portalTitle?: string }) {
  return (
    <AsyncBoundary what="this page" fallback={<ShellSkeleton />}>
      <RoutedPage portalTitle={portalTitle} />
    </AsyncBoundary>
  );
}
