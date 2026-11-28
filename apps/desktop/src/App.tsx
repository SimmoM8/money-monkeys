import { useState } from "react";
import { CURRENCY, type Currency, type MoneyMonkeysClient } from "@money-monkeys/core";
import { supabase } from "./lib/supabase";
import { useAuth } from "./features/auth/use-auth";
import SignIn from "./features/auth/SignIn";

const currency: Currency = CURRENCY;

function AuthGate({ client }: { client: MoneyMonkeysClient }) {
  const { session, loading, callbackError } = useAuth(client);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) setSignOutError("Could not sign out. Try again.");
    } catch {
      setSignOutError("Could not sign out. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (loading) return <p role="status">Restoring session…</p>;
  if (!session) return <SignIn client={client} callbackError={callbackError} />;

  return (
    <div className="auth-form">
      <p>Upcoming bills and monthly cash flow.</p>
      <p className="status">Signed in · Currency: {currency}</p>
      {session.user.email && <p className="account">{session.user.email}</p>}
      {signOutError && <p className="error" role="alert">{signOutError}</p>}
      <button className="secondary" type="button" disabled={signingOut}
        onClick={() => void signOut()}>
        {signingOut ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}

export default function App() {
  return (
    <main className="shell">
      <section className="welcome" aria-labelledby="welcome-title">
        <p className="eyebrow">PERSONAL FINANCE</p>
        <h1 id="welcome-title">Money Monkeys</h1>
        {supabase ? <AuthGate client={supabase} /> : (
          <p role="alert">
            Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in
            apps/desktop/.env, then restart Money Monkeys.
          </p>
        )}
      </section>
    </main>
  );
}
