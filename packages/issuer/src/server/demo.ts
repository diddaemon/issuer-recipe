import { resource, sleep, useScope, type Operation } from "effection";
import { DiddaemonError, type IssuerConnection, type RemoteCredential } from "./diddaemon.ts";

/**
 * A stand-in for diddaemon, in memory, for trying the app without one. Every issuance is
 * accepted by an imaginary wallet after `acceptAfterMs`. Recipients whose email starts with
 * `nowallet` have no wallet. It issues nothing real.
 */
export function useDemoConnection(options: { acceptAfterMs?: number } = {}): Operation<IssuerConnection> {
  const acceptAfterMs = options.acceptAfterMs ?? 3_000;
  return resource(function* (provide) {
    const ops = new Map<string, RemoteCredential>();
    let counter = 0;
    const said = () => `EDemoCredential${String(++counter).padStart(29, "0")}`;
    // Timers belong to the stand-in, not to whoever called it: a revoke's caller ends at once.
    const scope = yield* useScope();
    const later = (afterMs: number, body: () => void) => {
      void scope.run(function* () {
        yield* sleep(afterMs);
        body();
      });
    };
    yield* provide({
      aid: "EDemoIssuer000000000000000000000000000000000",
      *discover({ email }) {
        if (email.startsWith("nowallet")) throw new DiddaemonError(404, "no_holder");
        const aid = "EDemoWallet000000000000000000000000000000000";
        return { aid, oobi: `http://wallet.invalid/oobi/${aid}/agent` };
      },
      *issue(input) {
        if (ops.has(input.operationId)) return;
        const op: RemoteCredential = { operationId: input.operationId, state: "pending", reason: null, expiredPhase: null, said: null };
        ops.set(input.operationId, op);
        later(acceptAfterMs, () => {
          op.state = "issued";
          op.said = said();
        });
      },
      *list() {
        return [...ops.values()].map((op) => ({ ...op }));
      },
      *revoke(operationId) {
        const op = ops.get(operationId);
        if (!op) throw new DiddaemonError(404, "not_found");
        if (op.state !== "issued") throw new DiddaemonError(409, "not_issued");
        op.state = "revoking";
        later(acceptAfterMs, () => {
          op.state = "revoked";
        });
      },
    });
  });
}
