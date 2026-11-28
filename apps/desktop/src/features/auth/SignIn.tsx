import { useState, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { MoneyMonkeysClient } from "@money-monkeys/core";
import { NATIVE_AUTH_REDIRECT, WEB_AUTH_REDIRECT } from "../../lib/supabase";

type Props = { client: MoneyMonkeysClient; callbackError: string };

export default function SignIn({ client, callbackError }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "password") {
        const result = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (result.error) setError("Sign-in failed. Check your email and password and try again.");
      } else {
        const result = await client.auth.signInWithOtp({
          email: email.trim(),
          options: {
            shouldCreateUser: false,
            emailRedirectTo: isTauri() ? NATIVE_AUTH_REDIRECT : WEB_AUTH_REDIRECT,
          },
        });
        if (result.error) setError("Could not send a magic link. Check your email or try again later.");
        else setNotice("If the account exists, check your email. Open the link in the same app environment.");
      }
    } catch {
      setError("Unable to reach the sign-in service. Try again.");
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      <h2>{mode === "password" ? "Sign in" : "Sign in with a magic link"}</h2>
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="email" required
        value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
      {mode === "password" && <>
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required
          value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} />
      </>}
      {(error || callbackError) && <p className="error" role="alert">{error || callbackError}</p>}
      {notice && <p role="status">{notice}</p>}
      <button type="submit" disabled={busy}>
        {busy ? "Please wait…" : mode === "password" ? "Sign in" : "Send magic link"}
      </button>
      <button className="secondary" type="button" disabled={busy} onClick={() => {
        setMode(mode === "password" ? "magic" : "password");
        setPassword(""); setError(""); setNotice("");
      }}>
        {mode === "password" ? "Use a magic link instead" : "Use a password instead"}
      </button>
    </form>
  );
}
