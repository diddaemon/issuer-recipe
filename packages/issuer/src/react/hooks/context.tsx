import { createContext, useContext, useMemo, type ReactNode } from "react";
import { themeCss } from "../../core/theme.ts";
import { createIssuerApi } from "../data/client.ts";
import { IssuerStore } from "../state/store.ts";
import { useResourceSnapshot } from "./async.ts";

interface IssuerContext {
  store: IssuerStore;
  /** Where the issuer's pages are mounted in the app, such as `/issuer`; empty at the root. */
  basePath: string;
}

const Context = createContext<IssuerContext | null>(null);

export interface IssuerProviderProps {
  /** The issuer API's base URL. Default `${basePath}/api`. */
  apiBase?: string;
  basePath?: string;
  children: ReactNode;
}

/** Holds the one issuer store for everything inside it, and applies the definition's theme. */
export function IssuerProvider({ apiBase, basePath = "", children }: IssuerProviderProps) {
  const base = basePath.replace(/\/+$/, "");
  const store = useMemo(() => new IssuerStore(createIssuerApi(apiBase ?? `${base}/api`)), [apiBase, base]);
  const value = useMemo(() => ({ store, basePath: base }), [store, base]);
  return (
    <Context.Provider value={value}>
      <Theme store={store} />
      {children}
    </Context.Provider>
  );
}

/** The definition's colors and fonts, once it has loaded. It never suspends: the theme is not worth waiting for twice. */
function Theme({ store }: { store: IssuerStore }) {
  const issuer = useResourceSnapshot(store.issuer);
  return issuer.status === "ready" ? <style>{themeCss(issuer.value.definition)}</style> : null;
}

export function useIssuerContext(): IssuerContext {
  const value = useContext(Context);
  if (!value) throw new Error("Issuer hooks need an <IssuerProvider> above them");
  return value;
}
