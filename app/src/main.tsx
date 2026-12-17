import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IssuerProvider, IssuerRoutes } from "@diddaemon/issuer/react";
import "@diddaemon/issuer/react/styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <IssuerProvider>
      <IssuerRoutes />
    </IssuerProvider>
  </StrictMode>,
);
