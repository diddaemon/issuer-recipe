# Changelog

## 0.2.0

Needs `@diddaemon/client` 0.6.0 or a later 0.6 release.

**Issuing**

- An expired offer says whose side was late: the wallet did not answer or accept it, the issuer's
  approvers did not sign it, or the issuer did not finish after the wallet accepted. Before, it always
  blamed the wallet.
- Expiry is read from the client's `expiredPhase`, not from the words of the reason. Any other failure
  keeps diddaemon's own reason.
- Every pending issuance reports its `step` (`IssuanceView.step`, `Runner.stepOf`).

**React**

- Every wait is shown: skeletons, per-credential steps, pending buttons, and "Try again" after a failed
  load.
- `useIssuer`, `useSession` and `useRecords` suspend instead of returning `null`. Use them under
  `<AsyncBoundary>` or `<Suspense>`.
- `useSession` returns `{ person }`; `useSignIn` and `useSignOut` sign in and out.
- `useIssue(request)` returns an `IssueFlow`; `IssueButton` and `BatchProgress` take `flow`, and
  `OfferingCard` takes `credential`.
- `useStaff` is now `useStaffSession`, `useStaffSignIn`, `useStaffSignOut`, `useStaffIssuances` and
  `useStaffRow`.
- `useBatch` and `IssuerState` are gone.

An app that mounts only `IssuerProvider` and `IssuerRoutes` needs no code change.

**Server connections**

- `RemoteCredential` has `expiredPhase`, so an `IssuerConnection` of your own must return it (`null` when
  the offer did not expire).
- `remoteCredential` takes the client's `IssuerCredential` instead of an untyped record.

## 0.1.0

First release.
