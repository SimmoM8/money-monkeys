import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { MoneyMonkeysClient, Session } from "@money-monkeys/core";

type Auth = { client: MoneyMonkeysClient; session: Session | null; loading: boolean; error: string };
const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ client, children }: { client: MoneyMonkeysClient; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let received = false;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      received = true;
      setSession(next);
      setLoading(false);
    });
    void client.auth.getSession().then(({ data, error: failure }) => {
      if (!active || received) return;
      setSession(failure ? null : data.session);
      setLoading(false);
      if (failure) setError("Could not restore the session. Sign in again.");
    }).catch(() => {
      if (active && !received) { setLoading(false); setError("Could not restore the session."); }
    });
    const updateRefresh = (state: string | null | undefined) => {
      if (state === "active") void client.auth.startAutoRefresh().catch(() => undefined);
      else void client.auth.stopAutoRefresh().catch(() => undefined);
    };
    updateRefresh(AppState.currentState);
    const listener = AppState.addEventListener("change", updateRefresh);
    return () => {
      active = false;
      subscription.unsubscribe();
      listener.remove();
      void client.auth.stopAutoRefresh().catch(() => undefined);
    };
  }, [client]);
  return <AuthContext.Provider value={{ client, session, loading, error }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("Missing auth provider.");
  return value;
}
