import { useId, type FormEvent } from "react";
import { useSignIn } from "../hooks/issuer.ts";
import { PendingButton, StatusLine } from "../ui/loading.tsx";

/** The demonstration sign-in. It asks for the wallet's email and nothing else. */
export function SignIn() {
  const signIn = useSignIn();
  const inputId = useId();
  const hintId = useId();
  const ignoreWhilePending = (event: FormEvent) => {
    if (signIn.pending) event.preventDefault();
  };
  return (
    <form className="issuer-signin" action={signIn.action} onSubmit={ignoreWhilePending} aria-labelledby="issuer-signin-title">
      <h2 id="issuer-signin-title">Find your record</h2>
      <p id={hintId}>
        Enter the email address you use for your wallet. This demonstration finds a sample record by email only. It
        never asks for a state account or password.
      </p>
      <label htmlFor={inputId}>Wallet email address</label>
      <input id={inputId} name="email" type="email" autoComplete="email" required defaultValue={signIn.email}
        aria-describedby={hintId} readOnly={signIn.pending} />
      <PendingButton type="submit" className="issuer-pill issuer-pill-primary" pending={signIn.pending} pendingLabel="Finding your record…">
        Find my record
      </PendingButton>
      <StatusLine reserve message={signIn.pending ? "Looking up your record…" : null} error={signIn.error} />
    </form>
  );
}
