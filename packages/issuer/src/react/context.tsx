import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { themeCss } from "../core/theme.ts";
import type { BatchView, IssuanceView, MeView, PublicIssuer, SessionView } from "../core/api.ts";
import type { IssuerDefinition } from "../core/definition.ts";
import { apiCall, ApiFailure } from "./api.ts";
import { IssuerStore, type IssuerState } from "./store.ts";
import { navigate, useLocationPath } from "./router.ts";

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
  const store = useMemo(() => new IssuerStore(apiBase ?? `${base}/api`), [apiBase, base]);
  const value = useMemo(() => ({ store, basePath: base }), [store, base]);
  return (
    <Context.Provider value={value}>
      <Theme store={store} />
      {children}
    </Context.Provider>
  );
}

function Theme({ store }: { store: IssuerStore }) {
  const issuer = useSyncExternalStore(store.subscribe, () => store.getState().issuer, () => null);
  return issuer ? <style>{themeCss(issuer.definition)}</style> : null;
}

function useContextValue(): IssuerContext {
  const value = useContext(Context);
  if (!value) throw new Error("Issuer hooks need an <IssuerProvider> above them");
  return value;
}

function useSelect<T>(select: (state: IssuerState) => T): T {
  const { store } = useContextValue();
  return useSyncExternalStore(store.subscribe, () => select(store.getState()), () => select(store.getState()));
}

/** The issuer's public definition and AID; null while loading. */
export function useIssuer(): { issuer: PublicIssuer | null; definition: IssuerDefinition | null; error: ApiFailure | null } {
  const issuer = useSelect((state) => state.issuer);
  const error = useSelect((state) => state.errors.load ?? null);
  return { issuer, definition: issuer?.definition ?? null, error };
}

/** The demonstration sign-in: by the email of the person's wallet, nothing else. */
export function useSession(): {
  session: SessionView | null;
  signIn(email: string): Promise<unknown>;
  signOut(): Promise<unknown>;
  signingIn: boolean;
  error: ApiFailure | null;
} {
  const { store } = useContextValue();
  const session = useSelect((state) => state.session);
  const signingIn = useSelect((state) => Boolean(state.busy.signIn));
  const error = useSelect((state) => state.errors.signIn ?? null);
  return { session, signIn: store.signIn, signOut: store.signOut, signingIn, error };
}

/** The signed-in person's records and the latest issuance of each offering. */
export function useRecords(): { me: MeView | null; latest(offering: string): IssuanceView | null } {
  const me = useSelect((state) => state.me);
  return { me, latest: (offering) => me?.latest[offering] ?? null };
}

/** Issue a set or one offering, and what is left to issue. */
export function useIssue(request: string): {
  issue(): Promise<unknown>;
  due: string[];
  retrying: boolean;
  issuing: boolean;
  error: ApiFailure | null;
} {
  const { store } = useContextValue();
  useSelect((state) => state.me);
  const issuing = useSelect((state) => Boolean(state.busy[`issue:${request}`]));
  const error = useSelect((state) => state.errors[`issue:${request}`] ?? null);
  const due = store.due(request);
  return { issue: () => store.issue(request), due, retrying: store.failedBatches(request).length > 0, issuing, error };
}

/** One batch, read every two seconds while anything in it is pending. */
export function useBatch(id: string | null): { batch: BatchView | null; error: ApiFailure | null } {
  const { store } = useContextValue();
  const [batch, setBatch] = useState<BatchView | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let live = true;
    const read = async () => {
      try {
        const next = await apiCall<BatchView>(store.apiBase, "GET", `/batches/${encodeURIComponent(id)}`);
        if (!live) return;
        setBatch(next);
        setError(null);
        if (next.counts.pending) timer = setTimeout(read, 2_000);
      } catch (failure) {
        if (live) setError(failure as ApiFailure);
      }
    };
    void read();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, store]);
  return { batch, error };
}

/** The staff console's state and actions. */
export function useStaff() {
  const { store } = useContextValue();
  const staff = useSelect((state) => state.staff);
  const busy = useSelect((state) => state.busy);
  const errors = useSelect((state) => state.errors);
  useEffect(() => {
    if (staff.signedIn === null) void store.staffCheck();
  }, [staff.signedIn, store]);
  return {
    ...staff,
    busy,
    errors,
    signIn: store.staffSignIn,
    signOut: store.staffSignOut,
    revoke: store.staffRevoke,
    reissue: store.staffReissue,
    issue: store.staffIssue,
    refresh: () => store.staffRefresh(),
  };
}

/** The current path inside the issuer's pages, and a way to move. */
export function useIssuerPath(): { path: string; href(to: string): string; go(to: string): void } {
  const { basePath } = useContextValue();
  const full = useLocationPath();
  const path = full.startsWith(basePath) ? full.slice(basePath.length) || "/" : full;
  return { path, href: (to) => `${basePath}${to}`, go: (to) => navigate(`${basePath}${to}`) };
}
