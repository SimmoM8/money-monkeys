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

type Screen = "overview" | "bills" | "cash-flow" | "categories" | "subscriptions" | "debts" | "income" | "forecast" | "bank" | "planning" | "review";
const NAV: {label:string; items:{id:Screen;label:string;icon:string}[]}[] = [
 {label:"Workspace",items:[{id:"overview",label:"Overview",icon:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"},{id:"cash-flow",label:"Transactions",icon:"M4 6h16M4 12h16M4 18h16M17 3l3 3-3 3M7 15l-3 3 3 3"},{id:"bank",label:"Banks & accounts",icon:"M3 9l9-6 9 6M4 10h16M6 10v8M12 10v8M18 10v8M3 21h18"},{id:"review",label:"Review",icon:"M5 3h14v18H5z M8 8h8M8 12h8M8 16h5"}]},
 {label:"Commitments",items:[{id:"bills",label:"Bills",icon:"M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8M8 12h8"},{id:"subscriptions",label:"Subscriptions",icon:"M20 7H6l3-3M4 17h14l-3 3M20 7l-3 3M4 17l3-3"},{id:"debts",label:"Debts",icon:"M3 5h18v14H3z M3 10h18M7 15h4"},{id:"income",label:"Income sources",icon:"M12 3v15M6 12l6 6 6-6M4 21h16"}]},
 {label:"Planning",items:[{id:"forecast",label:"Forecast",icon:"M4 4v16h16M7 15l5-5 4 2 4-6"},{id:"planning",label:"Plans & goals",icon:"M4 4h16v16H4z M8 8h8M8 12h8M8 16h4"},{id:"categories",label:"Categories",icon:"M3 3h8l10 10-8 8L3 11z M7 7h.01"}]},
];
function NavIcon({path}:{path:string}){return <svg aria-hidden="true" className="nav-icon" viewBox="0 0 24 24"><path d={path}/></svg>;}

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
  const [screen, setScreen] = useState<Screen>("overview");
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
    <div className="finance-shell">
      <aside className="finance-sidebar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">M</span><div><h1>Money Monkeys</h1><p className="muted">Personal finance</p></div></div>
        <nav className="finance-nav" aria-label="Finance navigation">{NAV.map(group=><div className="nav-group" key={group.label}><span className="nav-label">{group.label}</span>{group.items.map(item=><button key={item.id} aria-current={screen===item.id?"page":undefined} disabled={signingOut} onClick={()=>setScreen(item.id)}><NavIcon path={item.icon}/>{item.label}</button>)}</div>)}</nav>
        <div className="sidebar-bottom"><span className="muted">{email}</span><button className="secondary" disabled={busy||signingOut} onClick={onSignOut}>{signingOut?"Signing out…":"Sign out"}</button></div>
      </aside>
      <main className="finance-main" aria-busy={busy}>
      <header className="finance-header"><div><p className="eyebrow">PERSONAL WORKSPACE</p><p className="muted">SEK · {new Intl.DateTimeFormat("sv-SE",{dateStyle:"long",timeZone:"UTC"}).format(new Date(today+"T00:00:00Z"))}</p></div><div className="header-actions"><button className="secondary" disabled={busy||signingOut} onClick={()=>void refresh()}>{busy?"Refreshing…":"Refresh"}</button></div></header>
      {signOutError && <p className="notice error" role="alert">{signOutError}</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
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
    </div>
  );
}
