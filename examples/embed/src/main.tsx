import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IssuerProvider, IssuerRoutes, useIssuer, useSession } from "@diddaemon/issuer/react";
import "@diddaemon/issuer/react/styles.css";

/** The host app's own page, reading issuer state through the hooks alone. */
function HostHome() {
  const { issuer } = useIssuer();
  const { session } = useSession();
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 40 * 16, margin: "3rem auto", padding: "0 1rem" }}>
      <h1>Neighborhood Hub</h1>
      <p>This is an existing app. The issuer is mounted under <code>/issuer</code>.</p>
      <p>
        {issuer ? `${issuer.name} issues ${issuer.offerings.length} credentials.` : "Loading the issuer…"}{" "}
        {session?.person ? `You are signed in as ${session.person.displayName}.` : null}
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
