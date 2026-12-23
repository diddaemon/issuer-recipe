import { call, createQueue, createSignal, resource, sleep, spawn, type Operation } from "effection";
import type { ExpiredWait } from "@diddaemon/client/issuer";
import { attributesFrom, type IssuerDefinition } from "../core/index.ts";
import type { FailureCode, IssuanceStep } from "../core/batch.ts";
import { asDiddaemonError, type IssuerConnection, type RemoteCredential } from "./diddaemon.ts";
import type { IssuanceRow, IssuanceStore, RecordSource } from "./store.ts";

/** Why an offer ran out of time, for people: whose side it still waited for. */
const EXPIRED_REASON: Record<ExpiredWait, string> = {
  holder_consent: "The offer expired before the wallet answered it.",
  holder_key_exchange: "The offer expired before the wallet accepted it.",
  group_approval: "The offer expired before the issuer's approvers signed it.",
  registry_update: "The wallet accepted the offer, but it expired before the issuer finished issuing.",
};

export interface RunnerOptions {
  definition: IssuerDefinition;
  connection: IssuerConnection;
  store: IssuanceStore;
  records: RecordSource;
  /** The tenant whose wallets are looked up by email, when it is not the issuer's own. */
  holderTenant?: string;
  /** Issuances waiting or being submitted at most; more answers busy. Default 64. */
  capacity?: number;
  /** Submissions in flight at once. Default 2. */
  workers?: number;
  /** Milliseconds between the one list read while anything is open. Default 2000. */
  pollEvery?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface Runner {
  /** True when `count` more issuances fit in the queue now. */
  hasRoom(count: number): boolean;
  /**
   * Queue issuances for submission, synchronously. Throws {@link BusyError} when they do not fit.
   * The returned operation ends when each has been submitted or has failed.
   */
  enqueue(ids: string[]): Operation<void>;
  /** Where a pending issuance stands; null in every other state. */
  stepOf(row: IssuanceRow): IssuanceStep | null;
  /** Ask diddaemon to revoke an issued credential; the poller sees it finish. */
  revoke(id: string): Operation<void>;
  /** One list read, applied to every open issuance. */
  poll(): Operation<void>;
  /** Ends once nothing is queued or being submitted. */
  idle(): Operation<void>;
}

export class BusyError extends Error {
  constructor() {
    super("The issuer is busy. Try again in a moment.");
    this.name = "BusyError";
  }
}

export class RevokeError extends Error {
  readonly code: "conflict" | "not_found" | "unavailable";
  constructor(code: RevokeError["code"], message: string) {
    super(message);
    this.name = "RevokeError";
    this.code = code;
  }
}

interface Job {
  id: string;
  done: Done;
}

/** One job's completion, carried with the job: the reply half of the connection. */
class Done {
  #finished = false;
  #queue = createQueue<void, never>();
  finish() {
    if (this.#finished) return;
    this.#finished = true;
    this.#queue.add();
  }
  *wait(): Operation<void> {
    yield* this.#queue.next();
    yield* afterSender();
  }
}

/**
 * A notification resumes its receiver inside the sender's own step. Let the sender finish that
 * step first, so a receiver that goes on to end the scope never halts a worker mid-step.
 */
function* afterSender(): Operation<void> {
  yield* call(() => Promise.resolve());
}

const FAILURES: Record<string, { failure: FailureCode; reason: string }> = {
  no_holder: { failure: "no_wallet", reason: "No wallet is set up for this email yet." },
};

/**
 * The batch runner: a bounded queue, a few submit workers and one poller. Each issuance is
 * submitted once with its own id as the operation id, so a restart resubmits safely; the poller
 * reads every open issuance with one `list()` call.
 */
export function useRunner(options: RunnerOptions): Operation<Runner> {
  const { definition, connection, store, records } = options;
  const capacity = options.capacity ?? 64;
  const workers = options.workers ?? 2;
  const pollEvery = options.pollEvery ?? 2_000;
  const now = () => (options.now ?? (() => new Date()))().toISOString();
  const log = options.log ?? (() => {});
  const offerings = new Map(definition.offerings.map((offering) => [offering.id, offering]));

  return resource(function* (provide) {
    const jobs = createQueue<Job, never>();
    const wake = createQueue<void, never>();
    const drained = createSignal<void, never>();
    let waiting = 0;
    /** What a submit worker is doing for an issuance right now. Anything else comes from its row. */
    const inFlight = new Map<string, "finding_wallet" | "submitting">();

    function stepOf(row: IssuanceRow): IssuanceStep | null {
      if (row.state !== "pending") return null;
      if (row.submitted) return "delivering";
      return inFlight.get(row.id) ?? "queued";
    }

    const fail = (row: IssuanceRow, failure: FailureCode, reason: string) =>
      store.updateIssuance(row.id, { state: failure === "expired" ? "expired" : "failed", failure, reason }, now());

    function* submit(id: string): Operation<void> {
      const row = store.issuance(id);
      if (!row || row.state !== "pending" || row.submitted) return;
      const person = records.person(row.personId);
      const offering = offerings.get(row.offering);
      const record = person?.records[row.offering];
      if (!person || !offering || !record) return fail(row, "rejected", "The record for this credential is missing.");
      try {
        inFlight.set(id, "finding_wallet");
        const wallet = yield* connection.discover({ email: person.email, tenant: options.holderTenant });
        inFlight.set(id, "submitting");
        yield* connection.issue({
          schema: offering.schema,
          recipient: { oobi: wallet.oobi },
          attributes: attributesFrom(offering.fields, record),
          operationId: row.id,
        });
      } catch (thrown) {
        const error = asDiddaemonError(thrown);
        log(`issue ${id} failed: ${error.status} ${error.code}`);
        const known = FAILURES[error.code];
        if (known) return fail(row, known.failure, known.reason);
        if (error.status === 400 || error.status === 422)
          return fail(row, "rejected", "The identity service refused this credential.");
        if (error.status === 409 || error.status === 401 || error.status === 403)
          return fail(row, "failed", "The issuer's account cannot issue right now.");
        return fail(row, "unavailable", "The identity service could not be reached. Try again.");
      } finally {
        inFlight.delete(id);
      }
      store.updateIssuance(id, { submitted: true }, now());
      wake.add();
    }

    function apply(row: IssuanceRow, remote: RemoteCredential) {
      const at = now();
      switch (remote.state) {
        case "pending":
          return;
        case "issued":
          if (row.state === "pending") store.updateIssuance(row.id, { state: "issued", said: remote.said }, at);
          return;
        case "revoking":
          if (row.state !== "revoking") store.updateIssuance(row.id, { state: "revoking" }, at);
          return;
        case "revoked":
          store.updateIssuance(row.id, { state: "revoked", said: remote.said ?? row.said }, at);
          return;
        case "failed": {
          if (row.state === "revoking") {
            store.updateIssuance(row.id, { state: "issued" }, at);
            return;
          }
          if (remote.expiredPhase) return fail(row, "expired", EXPIRED_REASON[remote.expiredPhase]);
          return fail(row, "failed", remote.reason ?? "The issuer's operation failed.");
        }
      }
    }

    function* poll(): Operation<void> {
      const open = store.open();
      if (!open.length) return;
      let remote: RemoteCredential[];
      try {
        remote = yield* connection.list();
      } catch (thrown) {
        const error = asDiddaemonError(thrown);
        log(`poll failed: ${error.status} ${error.code}`);
        return;
      }
      const byId = new Map(remote.map((item) => [item.operationId, item]));
      for (const row of store.open()) {
        const found = byId.get(row.id);
        if (found) apply(row, found);
      }
    }

    function add(ids: string[]): Operation<void> {
      const added = ids.map((id) => ({ id, done: new Done() }));
      waiting += added.length;
      for (const job of added) jobs.add(job);
      return (function* () {
        for (const job of added) yield* job.done.wait();
      })();
    }

    for (let worker = 0; worker < workers; worker++) {
      yield* spawn(function* () {
        for (;;) {
          const { value: job } = yield* jobs.next();
          try {
            yield* submit(job.id);
          } finally {
            waiting--;
            job.done.finish();
            if (waiting === 0) drained.send();
          }
        }
      });
    }

    yield* spawn(function* () {
      for (;;) {
        if (!store.open().length) {
          yield* wake.next();
          continue;
        }
        yield* poll();
        yield* sleep(pollEvery);
      }
    });

    // Work accepted before a restart: submit it again under the same operation ids.
    const recovered = store.unsubmitted().map((row) => row.id);
    if (recovered.length) log(`resubmitting ${recovered.length} issuance(s) after restart`);
    add(recovered);
    // A revoke asked for before a restart may not have reached diddaemon: ask again.
    for (const row of store.open().filter((item) => item.state === "revoking")) {
      yield* spawn(function* () {
        try {
          yield* connection.revoke(row.id);
        } catch (thrown) {
          const error = asDiddaemonError(thrown);
          if (error.status !== 409) log(`revoke ${row.id} after restart failed: ${error.status} ${error.code}`);
        }
      });
    }
    if (store.open().length) wake.add();

    yield* provide({
      hasRoom: (count) => waiting + count <= capacity,
      stepOf,
      enqueue(ids) {
        if (waiting + ids.length > capacity) throw new BusyError();
        return add(ids);
      },
      *revoke(id) {
        const row = store.issuance(id);
        if (!row) throw new RevokeError("not_found", "That credential does not exist.");
        if (row.state !== "issued") throw new RevokeError("conflict", "Only an issued credential can be revoked.");
        store.updateIssuance(id, { state: "revoking" }, now());
        try {
          yield* connection.revoke(id);
        } catch (thrown) {
          const error = asDiddaemonError(thrown);
          // Already revoking or revoked at diddaemon: the poller reads which.
          if (error.status === 409) {
            wake.add();
            return;
          }
          store.updateIssuance(id, { state: "issued" }, now());
          if (error.status === 404) throw new RevokeError("not_found", "The identity service does not know this credential.");
          throw new RevokeError("unavailable", "The identity service could not be reached. Try again.");
        }
        wake.add();
      },
      poll,
      *idle() {
        const changes = yield* drained;
        while (waiting > 0) yield* changes.next();
        yield* afterSender();
      },
    });
  });
}
