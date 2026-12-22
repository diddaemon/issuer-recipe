import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { IssuerProvider, IssuerRoutes, useIssuer, useSession } from "@diddaemon/issuer/react";
import "@diddaemon/issuer/react/styles.css";

/** What the host app says about the issuer, reading issuer state through the hooks alone. */
function IssuerSummary() {
  const { issuer } = useIssuer();
  const { person } = useSession();
  return (
    <>
      {issuer.name} issues {issuer.offerings.length} credentials.{" "}
      {person ? `You are signed in as ${person.displayName}.` : null}
    </>
  );
}

/** The host app's own page. The hooks suspend while they load, so it says what to show meanwhile. */
function HostHome() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 40 * 16, margin: "3rem auto", padding: "0 1rem" }}>
      <h1>Neighborhood Hub</h1>
      <p>This is an existing app. The issuer is mounted under <code>/issuer</code>.</p>
      <p>
        <Suspense fallback="Loading the issuer…">
          <IssuerSummary />
        </Suspense>
      </p>
      <p><a href="/issuer/">Open the issuer</a></p>
    </main>
  );
}

const inIssuer = window.location.pathname.startsWith("/issuer");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <IssuerProvider basePath="/issuer">{inIssuer ? <IssuerRoutes /> : <HostHome />}</IssuerProvider>
  </StrictMode>,
);
