import { ACTIVE_STATES, RETRYABLE_STATES, offeringsFor } from "../core/index.ts";
import type { BatchView, MeView, PublicIssuer, SessionView, StaffView } from "../core/api.ts";
import { ApiFailure, apiCall, idempotencyKey } from "./api.ts";

const POLL_MS = 2_000;

export interface IssuerState {
  issuer: PublicIssuer | null;
  session: SessionView | null;
  me: MeView | null;
  staff: { signedIn: boolean | null; view: StaffView | null };
  /** Actions in flight, by key: "signIn", "issue:<request>", "retry", "staff:<id>". */
  busy: Record<string, true>;
  /** The last error of each action, by the same keys, plus "load". */
  errors: Record<string, ApiFailure>;
}

const INITIAL: IssuerState = {
  issuer: null,
  session: null,
  me: null,
  staff: { signedIn: null, view: null },
  busy: {},
  errors: {},
};

/**
 * The browser's one store of issuer state, read through React's `useSyncExternalStore`. It polls
 * the issuer's own API (never diddaemon) every two seconds while a credential is on its way.
 */
export class IssuerStore {
  readonly apiBase: string;
  #state: IssuerState = INITIAL;
  #listeners = new Set<() => void>();
  #meTimer: ReturnType<typeof setTimeout> | null = null;
  #staffTimer: ReturnType<typeof setTimeout> | null = null;
  #started = false;

  constructor(apiBase: string) {
    this.apiBase = apiBase.replace(/\/+$/, "");
  }

  getState = (): IssuerState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (!this.#started) {
      this.#started = true;
      void this.load();
    }
    return () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size) this.#stopTimers();
    };
  };

  #set(patch: Partial<IssuerState>) {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }

  #stopTimers() {
    if (this.#meTimer) clearTimeout(this.#meTimer);
    if (this.#staffTimer) clearTimeout(this.#staffTimer);
    this.#meTimer = this.#staffTimer = null;
    this.#started = false;
  }

  async #act<T>(key: string, body: () => Promise<T>): Promise<T | null> {
    const { [key]: _old, ...errors } = this.#state.errors;
    this.#set({ busy: { ...this.#state.busy, [key]: true }, errors });
    try {
      return await body();
    } catch (error) {
      const failure = error instanceof ApiFailure ? error : new ApiFailure(0, "unavailable", "Something went wrong. Try again.");
      this.#set({ errors: { ...this.#state.errors, [key]: failure } });
      return null;
    } finally {
      const { [key]: _done, ...busy } = this.#state.busy;
      this.#set({ busy });
    }
  }

  #call<T>(method: string, path: string, body?: unknown) {
    return apiCall<T>(this.apiBase, method, path, body);
  }

  async load() {
    await this.#act("load", async () => {
      const [issuer, session] = await Promise.all([
        this.#call<PublicIssuer>("GET", "/issuer"),
        this.#call<SessionView>("GET", "/session"),
      ]);
      this.#set({ issuer, session });
      if (session.person) await this.refreshMe();
    });
  }

  async refreshMe() {
    if (this.#meTimer) clearTimeout(this.#meTimer);
    this.#meTimer = null;
    try {
      const me = await this.#call<MeView>("GET", "/me");
      this.#set({ me });
      const moving = Object.values(me.latest).some((item) => item.state === "pending" || item.state === "revoking");
      if (moving && this.#listeners.size) this.#meTimer = setTimeout(() => void this.refreshMe(), POLL_MS);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) this.#set({ me: null, session: { gate: true, person: null } });
      else if (this.#listeners.size) this.#meTimer = setTimeout(() => void this.refreshMe(), POLL_MS * 2);
    }
  }

  signIn = (email: string) =>
    this.#act("signIn", async () => {
      const session = await this.#call<SessionView>("POST", "/session", { email });
      this.#set({ session });
      await this.refreshMe();
    });

  signOut = () =>
    this.#act("signOut", async () => {
      const session = await this.#call<SessionView>("DELETE", "/session");
      this.#set({ session, me: null });
    });

  /** Offerings of a request the person can still be issued. */
  due(request: string): string[] {
    const { issuer, me } = this.#state;
    if (!issuer || !me) return [];
    return (offeringsFor(issuer.definition, request) ?? []).filter((id) => {
      const state = me.latest[id]?.state;
      return me.records[id] && !(state && (ACTIVE_STATES.has(state) || state === "revoked"));
    });
  }

  /** Issue a set or one offering. One key per click: a repeated click is the same batch. */
  issue = (request: string) =>
    this.#act(`issue:${request}`, async () => {
      const { issuer, me } = this.#state;
      const ids = issuer ? (offeringsFor(issuer.definition, request) ?? []) : [];
      const untried = ids.filter((id) => me?.records[id] && !me.latest[id]);
      const failed = this.failedBatches(request);
      for (const id of failed) await this.#call<BatchView>("POST", `/batches/${encodeURIComponent(id)}/retry`, {});
      if (untried.length || !failed.length) {
        await this.#call<BatchView>("POST", "/batches", { request, idempotencyKey: idempotencyKey() });
      }
      await this.refreshMe();
    });

  /** Batches holding a failed or expired credential of this request: a retry sends only those. */
  failedBatches(request: string): string[] {
    const { issuer, me } = this.#state;
    if (!issuer || !me) return [];
    const ids = offeringsFor(issuer.definition, request) ?? [];
    return [...new Set(ids.map((id) => me.latest[id]).filter((item) => item && RETRYABLE_STATES.has(item.state)).map((item) => item!.batch))];
  }

  // ---------------- staff ----------------

  async staffCheck() {
    try {
      const { staff } = await this.#call<{ staff: boolean }>("GET", "/staff/session");
      this.#set({ staff: { ...this.#state.staff, signedIn: staff } });
      if (staff) await this.staffRefresh();
    } catch (error) {
      this.#set({ errors: { ...this.#state.errors, staff: error as ApiFailure } });
    }
  }

  staffSignIn = (passcode: string) =>
    this.#act("staffSignIn", async () => {
      await this.#call("POST", "/staff/session", { passcode });
      this.#set({ staff: { ...this.#state.staff, signedIn: true } });
      await this.staffRefresh();
    });

  staffSignOut = () =>
    this.#act("staffSignOut", async () => {
      await this.#call("DELETE", "/staff/session");
      this.#set({ staff: { signedIn: false, view: null } });
    });

  async staffRefresh() {
    if (this.#staffTimer) clearTimeout(this.#staffTimer);
    this.#staffTimer = null;
    try {
      const view = await this.#call<StaffView>("GET", "/staff/issuances");
      this.#set({ staff: { signedIn: true, view } });
      const moving = view.issuances.some((item) => item.state === "pending" || item.state === "revoking");
      if (moving && this.#listeners.size) this.#staffTimer = setTimeout(() => void this.staffRefresh(), POLL_MS);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) this.#set({ staff: { signedIn: false, view: null } });
    }
  }

  staffRevoke = (id: string) =>
    this.#act(`staff:${id}`, async () => {
      await this.#call("POST", `/staff/issuances/${encodeURIComponent(id)}/revoke`, {});
      await this.staffRefresh();
    });

  staffReissue = (id: string) =>
    this.#act(`staff:${id}`, async () => {
      await this.#call("POST", `/staff/issuances/${encodeURIComponent(id)}/reissue`, {});
      await this.staffRefresh();
    });

  staffIssue = (person: string, offering: string) =>
    this.#act(`staff:${person}:${offering}`, async () => {
      await this.#call("POST", "/staff/issuances", { person, offering, idempotencyKey: idempotencyKey() });
      await this.staffRefresh();
    });
}
