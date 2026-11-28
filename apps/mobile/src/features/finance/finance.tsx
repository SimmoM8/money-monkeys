import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { createFinanceRepository, swedenToday, type FinanceRepository, type FinanceSnapshot, type MoneyMonkeysClient } from "@money-monkeys/core";

type Finance = {
  repository: FinanceRepository; snapshot: FinanceSnapshot | null; today: string;
  busy: boolean; disabled: boolean; error: string;
  refresh: () => Promise<void>; run: (operation: () => Promise<void>) => Promise<boolean>;
};
const Context = createContext<Finance | null>(null);

export function FinanceProvider({ client, userId, children }: { client: MoneyMonkeysClient; userId: string; children: ReactNode }) {
  const repository = useMemo(() => createFinanceRepository(client, userId), [client, userId]);
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [today, setToday] = useState(swedenToday);
  const active = useRef(false);
  const locked = useRef(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    const request = ++generation.current;
    setBusy(true); setError("");
    try {
      const result = await repository.load();
      if (active.current && request === generation.current) {
        setSnapshot(result); setToday(swedenToday()); setStale(false);
      }
    } catch {
      if (active.current && request === generation.current) {
        setStale(true); setError("Could not load finances. Pull to refresh.");
      }
    } finally {
      if (request === generation.current) {
        locked.current = false;
        if (active.current) setBusy(false);
      }
    }
  }, [repository]);

  useEffect(() => {
    active.current = true;
    void refresh();
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") void refresh(); });
    const timer = setInterval(() => setToday(swedenToday()), 60_000);
    return () => { active.current = false; generation.current++; locked.current = false; listener.remove(); clearInterval(timer); };
  }, [refresh]);

  async function run(operation: () => Promise<void>): Promise<boolean> {
    if (locked.current || stale) return false;
    locked.current = true; setBusy(true); setError("");
    let saved = false;
    try { await operation(); saved = true; }
    catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : "Could not save change."); }
    try {
      const result = await repository.load();
      if (active.current) { setSnapshot(result); setToday(swedenToday()); setStale(false); }
    } catch {
      if (active.current) {
        setStale(true);
        setError(saved ? "Saved, but refresh failed. Pull to refresh before another change." : "Change unconfirmed. Pull to refresh before retrying.");
      }
    } finally { locked.current = false; if (active.current) setBusy(false); }
    return saved;
  }

  return <Context.Provider value={{ repository, snapshot, today, busy, disabled: busy || stale, error, refresh, run }}>{children}</Context.Provider>;
}

export function useFinance() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing finance provider.");
  return value;
}
