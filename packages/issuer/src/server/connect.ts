import type { Operation } from "effection";
import { createIssuerClient } from "@diddaemon/client/issuer";
import { asDiddaemonError, remoteCredential, type IssuerConnection } from "./diddaemon.ts";

/** The organization's diddaemon login. The password is used to sign in and not kept. */
export interface DiddaemonLogin {
  origin: string;
  tenant: string;
  email: string;
  password: string;
}

/** Sign in to diddaemon as the issuing organization, through `@diddaemon/client`. */
export function* connectDiddaemon(login: DiddaemonLogin): Operation<IssuerConnection> {
  const client = yield* guarded(() => createIssuerClient(login));
  return {
    aid: client.aid,
    *discover(by) {
      return yield* guarded(() => client.discover(by));
    },
    *issue(input) {
      yield* guarded(() => client.issue(input));
    },
    *list() {
      return (yield* guarded(() => client.list())).map(remoteCredential);
    },
    *revoke(operationId) {
      yield* guarded(() => client.revoke(operationId));
    },
  };
}

function* guarded<T>(body: () => Operation<T>): Operation<T> {
  try {
    return yield* body();
  } catch (error) {
    throw asDiddaemonError(error);
  }
}
