import { useState, type ReactNode } from "react";
import type { MoneyMonkeysClient } from "@money-monkeys/core";
import { supabase } from "./lib/supabase";
import { useAuth } from "./features/auth/use-auth";
import SignIn from "./features/auth/SignIn";
import FinanceWorkspace from "./features/finance/FinanceWorkspace";
import { useAppUpdater, type AppUpdater } from "./features/updater/use-app-updater";

function Welcome({ children }: { children: ReactNode }) {
  return (
    <main className="shell">
      <section className="welcome" aria-labelledby="welcome-title">
        <p className="eyebrow">PERSONAL FINANCE</p>
        <h1 id="welcome-title">Money Monkeys</h1>
        {children}
      </section>
    </main>
  );
}

function AuthGate({ client, updater }: { client: MoneyMonkeysClient; updater: AppUpdater }) {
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

  if (loading) return <Welcome><p role="status">Restoring session…</p></Welcome>;
  if (!session) return <Welcome><SignIn client={client} callbackError={callbackError} /></Welcome>;

  return <FinanceWorkspace key={session.user.id} client={client} userId={session.user.id}
    email={session.user.email} signingOut={signingOut} signOutError={signOutError}
    onSignOut={() => void signOut()} updater={updater} />;
}

export default function App() {
  const updater = useAppUpdater();
  if (supabase) return <AuthGate client={supabase} updater={updater} />;
  return <Welcome><p role="alert">
    Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in
    apps/desktop/.env, then restart Money Monkeys.
  </p></Welcome>;
}
