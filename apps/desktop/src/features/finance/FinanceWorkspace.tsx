import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFinanceRepository, swedenToday, type FinanceSnapshot, type MoneyMonkeysClient } from "@money-monkeys/core";
const BillsScreen = lazy(() => import("./BillsScreen"));
const OverviewScreen = lazy(() => import("./OverviewScreen"));
const CashFlowScreen = lazy(() => import("./CashFlowScreen"));
const CatalogScreen = lazy(() => import("./CatalogScreen"));
const ForecastScreen = lazy(() => import("./ForecastScreen"));
const BankScreen = lazy(() => import("./BankScreen"));
const PlanningScreen = lazy(() => import("./PlanningScreen"));
const ReviewScreen = lazy(() => import("./ReviewScreen"));

type Props = {
  client: MoneyMonkeysClient;
  userId: string;
  email: string | undefined;
  signingOut: boolean;
  signOutError: string;
  onSignOut: () => void;
};

export default function FinanceWorkspace({ client, userId, email, signingOut, signOutError, onSignOut }: Props) {
  const repository = useMemo(() => createFinanceRepository(client, userId), [client, userId]);
  const [screen, setScreen] = useState<"overview" | "bills" | "cash-flow" | "categories" | "subscriptions" | "debts" | "income" | "forecast" | "bank" | "planning" | "review">("overview");
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [today, setToday] = useState(swedenToday);
  const active = useRef(false);
  const locked = useRef(false);
  const version = useRef(0);

  const refresh = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    const request = ++version.current;
    setBusy(true);
    setError("");
    try {
      const result = await repository.load();
      if (active.current && request === version.current) {
        setSnapshot(result);
        setToday(swedenToday());
        setStale(false);
      }
    } catch {
      if (active.current && request === version.current) {
        setError("Could not load your finances. Check your connection and refresh.");
        setStale(true);
      }
    } finally {
      if (request === version.current) {
        locked.current = false;
        if (active.current) setBusy(false);
      }
    }
  }, [repository]);

  useEffect(() => {
    active.current = true;
    void refresh();
    return () => { active.current = false; version.current++; locked.current = false; };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(swedenToday()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  async function run(operation: () => Promise<void>): Promise<boolean> {
    if (locked.current || stale || signingOut) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      await operation();
      saved = true;
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : "Could not save your change.");
    }
    try {
      const result = await repository.load();
      if (active.current) {
        setSnapshot(result);
        setToday(swedenToday());
        setStale(false);
      }
    } catch {
      if (active.current) {
        setStale(true);
        setError(saved ? "Change saved, but refresh failed. Refresh before making another change." :
          "Change could not be confirmed. Refresh before retrying.");
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
    return saved;
  }

  const disabled = busy || stale || signingOut;
  return (
    <main className="finance-shell">
      <header className="finance-header">
        <div><p className="eyebrow">PERSONAL FINANCE · SEK</p><h1>Money Monkeys</h1></div>
        <div className="account-actions"><span className="muted">{email}</span>
          <button disabled={busy || signingOut} className="secondary" onClick={onSignOut}>{signingOut ? "Signing out…" : "Sign out"}</button></div>
      </header>
      <nav className="finance-nav" aria-label="Finance navigation">
        <button aria-pressed={screen === "overview"} disabled={busy || signingOut} onClick={() => setScreen("overview")}>Overview</button>
        <button aria-pressed={screen === "bills"} disabled={busy || signingOut} onClick={() => setScreen("bills")}>Bills</button>
        <button aria-pressed={screen === "cash-flow"} disabled={busy || signingOut} onClick={() => setScreen("cash-flow")}>Cash flow</button>
        <button aria-pressed={screen === "categories"} disabled={busy || signingOut} onClick={() => setScreen("categories")}>Categories</button>
        <button aria-pressed={screen === "subscriptions"} disabled={busy || signingOut} onClick={() => setScreen("subscriptions")}>Subscriptions</button>
        <button aria-pressed={screen === "debts"} disabled={busy || signingOut} onClick={() => setScreen("debts")}>Debts</button>
        <button aria-pressed={screen === "forecast"} disabled={busy || signingOut} onClick={() => setScreen("forecast")}>Forecast</button>
        <button aria-pressed={screen === "income"} disabled={busy || signingOut} onClick={() => setScreen("income")}>Income sources</button>
        <button aria-pressed={screen === "bank"} disabled={busy || signingOut} onClick={() => setScreen("bank")}>Bank</button>
        <button aria-pressed={screen === "planning"} disabled={busy || signingOut} onClick={() => setScreen("planning")}>Planning</button>
        <button aria-pressed={screen === "review"} disabled={busy || signingOut} onClick={() => setScreen("review")}>Review</button>
        <button className="secondary refresh" disabled={busy || signingOut} onClick={() => void refresh()}>Refresh</button>
      </nav>
      {signOutError && <p className="error" role="alert">{signOutError}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="muted" role="status">{snapshot ? "Updating finances…" : "Loading finances…"}</p>}
      {!snapshot && !busy && <p className="empty">Refresh to load your finances.</p>}
      <Suspense fallback={<p className="muted" role="status">Loading screen…</p>}>{snapshot && (screen === "overview"
        ? <OverviewScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "bills"
        ? <BillsScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "cash-flow"
        ? <CashFlowScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "forecast"
        ? <ForecastScreen snapshot={snapshot} today={today} onManageIncome={() => setScreen("income")} />
        : screen === "bank"
        ? <BankScreen client={client} userId={userId} today={today} busy={disabled} run={run} />
        : screen === "planning"
        ? <PlanningScreen client={client} userId={userId} busy={disabled} />
        : screen === "review"
        ? <ReviewScreen client={client} userId={userId} today={today} busy={disabled} run={run} />
        : <CatalogScreen key={screen} section={screen} snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />)}</Suspense>
    </main>
  );
}
