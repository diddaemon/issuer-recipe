import type { IssuanceView, MeView, PublicIssuer, SessionView, StaffView } from "../../core/api.ts";
import { ApiFailure, idempotencyKey } from "../data/api.ts";
import type { IssuerApi } from "../data/client.ts";
import { credentialsOf, isMoving, issuePlan } from "./issuing.ts";
import { browserClock, Resource, type Clock, type Polling } from "./resource.ts";

const POLL_MS = 2_000;
const SIGNED_OUT: SessionView = { gate: true, person: null };

const isUnauthorized = (thrown: unknown) => thrown instanceof ApiFailure && thrown.status === 401;

/**
 * The browser's issuer state: one {@link Resource} per thing the server holds, and the commands
 * that change them. A command resolves once the resources show its result and rejects with an
 * `ApiFailure`; whether one is running, and its error, belong to whoever started it.
 *
 * It reads the issuer's own API, never diddaemon, and reads again every two seconds while a
 * credential is on its way.
 */
export class IssuerStore {
  readonly api: IssuerApi;
  readonly issuer: Resource<PublicIssuer>;
  readonly session: Resource<SessionView>;
  /** The signed-in person's records and latest issuances. Read it only while someone is signed in. */
  readonly me: Resource<MeView>;
  readonly staffSession: Resource<boolean>;
  /** Every issuance, for staff. Read it only while staff are signed in. */
  readonly staffIssuances: Resource<StaffView>;

  constructor(api: IssuerApi, clock: Clock = browserClock) {
    this.api = api;
    const whileMoving = <T>(issuances: (value: T) => IssuanceView[]): Polling<T> => ({
      while: (value) => issuances(value).some(isMoving),
      every: POLL_MS,
      clock,
    });
    this.issuer = new Resource(() => api.issuer());
    this.session = new Resource(() => this.#readSession());
    this.me = new Resource(() => this.#readMe(), whileMoving((me) => Object.values(me.latest)));
    this.staffSession = new Resource(() => this.#readStaffSession());
    this.staffIssuances = new Resource(() => this.#readStaffIssuances(), whileMoving((view) => view.issuances));
  }

  /** Start the two reads every page needs, side by side. */
  preload(): void {
    void this.issuer.read();
    void this.session.read();
  }

  /** Someone already signed in will want their records: start that read without waiting to be asked. */
  async #readSession(): Promise<SessionView> {
    const session = await this.api.session();
    if (session.person) void this.me.read();
    return session;
  }

  async #readStaffSession(): Promise<boolean> {
    const { staff } = await this.api.staffSession();
    if (staff) void this.staffIssuances.read();
    return staff;
  }

  /** A session that ended on the server ends here too. */
  async #readMe(): Promise<MeView> {
    try {
      return await this.api.me();
    } catch (thrown) {
      if (isUnauthorized(thrown)) {
        this.session.set(SIGNED_OUT);
        this.me.clear();
      }
      throw thrown;
    }
  }

  async #readStaffIssuances(): Promise<StaffView> {
    try {
      return await this.api.staffIssuances();
    } catch (thrown) {
      if (isUnauthorized(thrown)) {
        this.staffSession.set(false);
        this.staffIssuances.clear();
      }
      throw thrown;
    }
  }

  // ---------------- resident ----------------

  /** Sign in by wallet email. The records are loaded before the session shows, so the page changes once. */
  signIn = async (email: string): Promise<void> => {
    const session = await this.api.signIn(email);
    this.me.clear();
    await this.me.refresh();
    this.session.set(session);
  };

  signOut = async (): Promise<void> => {
    const session = await this.api.signOut();
    this.session.set(session);
    this.me.clear();
  };

  /**
   * Issue a set or one offering: retry what failed and start what was never tried. The records
   * are read again even when a call fails, since an earlier one may have changed them.
   */
  issue = async (request: string): Promise<void> => {
    const [issuer, me] = await Promise.all([this.issuer.read(), this.me.read()]);
    const plan = issuePlan(credentialsOf(issuer.definition, me, request));
    try {
      for (const batch of plan.retry) await this.api.retryBatch(batch);
      if (plan.startNew) await this.api.createBatch(request, idempotencyKey());
    } finally {
      await this.me.refresh();
    }
  };

  // ---------------- staff ----------------

  /** The list is loaded before the session shows, as for a resident. */
  staffSignIn = async (passcode: string): Promise<void> => {
    await this.api.staffSignIn(passcode);
    this.staffIssuances.clear();
    await this.staffIssuances.refresh();
    this.staffSession.set(true);
  };

  staffSignOut = async (): Promise<void> => {
    await this.api.staffSignOut();
    this.staffSession.set(false);
    this.staffIssuances.clear();
  };

  revoke = (id: string): Promise<void> => this.#thenRefreshStaff(() => this.api.revoke(id));

  reissue = (id: string): Promise<void> => this.#thenRefreshStaff(() => this.api.reissue(id));

  issueTo = (person: string, offering: string): Promise<void> =>
    this.#thenRefreshStaff(() => this.api.issueTo(person, offering, idempotencyKey()));

  async #thenRefreshStaff(change: () => Promise<unknown>): Promise<void> {
    try {
      await change();
    } finally {
      await this.staffIssuances.refresh();
    }
  }
}
