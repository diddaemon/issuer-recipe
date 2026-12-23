# Issuer recipe

A white-label credential issuer for [diddaemon](https://github.com/diddaemon/diddaemon). diddaemon
holds the issuer's identity and runs its issuing agent; this recipe supplies the issuer's server,
HTTP API and React pages. Mount it in an existing React app or run the stock app unchanged.

| Path | What |
|---|---|
| `packages/issuer` | `@diddaemon/issuer`: `core` (definition, validation, states), `server` (batch runner, HTTP, SQLite), `react` (provider, hooks, pages, styles) |
| `app` | The stock issuer for a fictional "Example State": Vite app, Node server, Dockerfile |
| `examples/embed` | The recipe mounted in an existing React and Hono app |

## How it works

- **White-labeling is data.** An `IssuerDefinition` names the brand, theme, categories, departments,
  credentials ("offerings") and one-click sets. At startup the server recomputes each schema's SAID
  from its bytes, checks every field against the schema and every record against the fields, and
  refuses to start if anything is wrong.
- **One issuer, one login.** The server signs in to diddaemon as the issuing organization through
  `@diddaemon/client/issuer`. The issuing keys stay in diddaemon's agent. The browser never talks to
  diddaemon and never sees the login.
- **Batches.** Issuing a set starts one issuance per credential. A batch has no state of its own, so
  "2 of 3 issued" is a real outcome, and a retry sends only the failed ones. Each issuance's id is its
  diddaemon operation id, so the same click twice (same idempotency key) is the same batch, and a
  restart resubmits interrupted work without duplicates.
- **One poll.** A single `list()` read every two seconds updates every open issuance, whatever their
  number. diddaemon limits each account to 120 signed requests a minute.
- **Expiry names the late side.** An offer lapses after diddaemon's exchange deadline. The reason says
  whether the wallet, the issuer's approvers or the issuer's registry update was late, from the
  client's `expiredPhase`. A retry makes a new offer.
- **Bounded.** Submissions go through a bounded queue with a few workers (Effection). When it is full
  the API answers `503 busy`.
- **Guarded.** A passcode gate serves nothing of the app before the passcode. Sessions are signed,
  httpOnly, SameSite=Strict cookies. Mutations refuse foreign origins and non-JSON bodies. Login,
  staff and sign-in attempts are limited per client. Every answer carries `X-Robots-Tag: noindex`.
- **Staff console.** A separate passcode opens a list of every issuance with revoke and issue again.
- **Every wait is shown.** A pending issuance reports its step: `queued`, `finding_wallet` and
  `submitting` from the recipe's own queue, then `delivering` for all of diddaemon's operation,
  which its issuer client reports only as pending. The pages show it per credential, with placeholders the shape of what is loading,
  buttons that say what they are doing, and a reason and "Try again" when a load fails.

## React

`@diddaemon/issuer/react` is three layers, each knowing only the one below:

| Layer | Where | What |
|---|---|---|
| Data access | `data/` | `IssuerApi`: one function per route, no state |
| Loading state | `state/` | `Resource`: one remote value that is pending, ready or failed; `IssuerStore`: a resource per thing the server holds, and the commands that change them |
| React | `hooks/`, `ui/`, `pages/` | Hooks that read resources and run commands; the loading primitives; the pages |

Hooks that read (`useIssuer`, `useSession`, `useRecords`, `useStaffIssuances`) suspend until loaded,
so wrap what uses them in `<AsyncBoundary fallback={...}>` (Suspense plus "Try again") or your own
`<Suspense>`. Actions run as React transitions: `useCommand` gives `{ run, pending, error }`, the two
forms use `useActionState`, and issuing and revoking show at once through `useOptimistic`. The
primitives are `Spinner`, `Skeleton`, `LoadingRegion`, `PendingButton`, `StatusLine` and
`AsyncBoundary`; `IssuerRoutes` needs none of this from you.

## API

| Route | Use |
|---|---|
| `GET /api/issuer` | Public definition, issuer AID, offerings and schema SAIDs |
| `POST /api/gate` | The passcode gate (form or JSON) |
| `GET`, `POST`, `DELETE /api/session` | Session state; sign in to a record by its wallet email; sign out |
| `GET /api/me` | The person's records and the latest issuance of each credential |
| `POST /api/batches` | `{request, idempotencyKey}`: issue a set or one credential |
| `GET /api/batches/:id`, `POST /api/batches/:id/retry` | Status; retry the failed ones |
| `/api/staff/session`, `GET /api/staff/issuances`, `POST /api/staff/issuances/:id/revoke`, `…/reissue` | Staff console |
| `GET /oobi/:said`, `GET /healthz`, `GET /robots.txt` | Schemas; health; no indexing |

## How a credential finds its wallet

The organization's agent can issue to any identifier whose OOBI it has resolved. The recipe knows a
person by the wallet email on their record, so it first asks diddaemon for that email's OOBI
(`discover`), then issues to the OOBI (`issue`). When the wallets belong to another diddaemon tenant,
name it in `DD_HOLDER_TENANT`; that tenant's manager must allow the lookup. Issuing needs no permission.

## Install

```sh
npm install @diddaemon/issuer @diddaemon/client
```

`@diddaemon/issuer` 0.2 needs `@diddaemon/client` 0.6. What changed is in the
[changelog](https://github.com/diddaemon/issuer-recipe/blob/main/packages/issuer/CHANGELOG.md).

## Run the stock app

Node 24 or later.

```sh
npm install
npm run build
npm run demo --workspace example-state-issuer   # http://127.0.0.1:8791, passcode "example"
```

`demo` uses an in-memory stand-in for diddaemon. Against a real diddaemon, run `app/server.ts` with
`DD_ORIGIN`, `DD_TENANT`, `DD_HOLDER_TENANT`, `ORG_EMAIL`, `ORG_PASSWORD_FILE`,
`PORTAL_PASSCODE_FILE`, `STAFF_PASSCODE_FILE`, `SESSION_SECRET_FILE`, `DATA_DIR`, `SEED_FILE` and
optionally `WALLET_URL`. Secrets are read from files and never logged.

## Develop

```sh
npm test            # definition validation, batch runner against a fake diddaemon, HTTP auth, browser boundary
npm run test:browser # builds, then the loading states of the stock app in Chromium (npx playwright install chromium once)
npm run typecheck
npm run pack:issuer # writes ../dist/diddaemon-issuer-0.2.0.tgz
```

## License

Apache-2.0
