import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFinanceRepository, createDataAccess, swedenToday, EMPTY_WORKSPACE_EXTRAS, type WorkspaceExtras, type FinanceSnapshot, type MoneyMonkeysClient } from "@money-monkeys/core";
const BillsScreen = lazy(() => import("./BillsScreen"));
const OverviewScreen = lazy(() => import("./OverviewScreen"));
const CashFlowScreen = lazy(() => import("./CashFlowScreen"));
const CatalogScreen = lazy(() => import("./CatalogScreen"));
const ForecastScreen = lazy(() => import("./ForecastScreen"));
const BankScreen = lazy(() => import("./BankScreen"));
const PlanningScreen = lazy(() => import("./PlanningScreen"));
const ReviewScreen = lazy(() => import("./ReviewScreen"));

import RedesignPages from "./redesign/RedesignPages";
import type { Page } from "./redesign/parts";
import UpdateBanner from "../updater/UpdateBanner";
import { updateInProgress } from "../updater/updater-controller";
import type { AppUpdater } from "../updater/use-app-updater";
type ManagementScreen = "overview" | "bills" | "cash-flow" | "categories" | "subscriptions" | "debts" | "income" | "forecast" | "bank" | "planning" | "review";
const TABS:readonly {id:Page;label:string}[]=[{id:"home",label:"Home"},{id:"spending",label:"Spending"},{id:"forecast",label:"Forecast"},{id:"debts",label:"Debts"}];
const MANAGEMENT:readonly {id:ManagementScreen;label:string}[]=[{id:"bank",label:"Banks & accounts"},{id:"review",label:"Review"},{id:"bills",label:"Bills & payments"},{id:"cash-flow",label:"Transactions & editing"},{id:"subscriptions",label:"Subscriptions"},{id:"debts",label:"Manage debts"},{id:"income",label:"Income sources"},{id:"planning",label:"Plans, notes & goals"},{id:"categories",label:"Categories"},{id:"forecast",label:"12-month forecast"},{id:"overview",label:"Detailed overview"}];
function pageFromHash():Page{const page=new URLSearchParams(location.hash.slice(1)).get("page");return TABS.find(t=>t.id===page)?.id??"home";}
type Props = {
  client: MoneyMonkeysClient;
  userId: string;
  email: string | undefined;
  signingOut: boolean;
  signOutError: string;
  onSignOut: () => void;
  updater: AppUpdater;
};

export default function FinanceWorkspace({ client, userId, email, signingOut, signOutError, onSignOut, updater }: Props) {
  const repository = useMemo(() => createFinanceRepository(client, userId), [client, userId]);
  const [page,setPage]=useState<Page>(pageFromHash);
  const [screen,setScreen]=useState<ManagementScreen|null>(null);
  const [editDebtId,setEditDebtId]=useState<string|null>(null);
  const [extras,setExtras]=useState<WorkspaceExtras>(EMPTY_WORKSPACE_EXTRAS);
  const menu=useRef<HTMLDetailsElement>(null);
  function navigate(next:Page){
    setScreen(null);setPage(next);if(menu.current)menu.current.open=false;
    const url=new URL(location.href);url.hash="page="+next;history.replaceState(null,"",url);window.scrollTo(0,0);
  }
  function manage(next:ManagementScreen,id?:string){setEditDebtId(next==="debts"?id??null:null);setScreen(next);if(menu.current)menu.current.open=false;window.scrollTo(0,0);}
  const load=useCallback(async()=>{
    const result=await repository.load();
    const access=createDataAccess(client,userId);
    // Secondary data is owner-scoped. Failure is explicit and does not erase the main snapshot.
    const extra=await Promise.all([access.read("bank_accounts",{select:["id","name","iban_masked"]}),access.read("plans"),access.read("notes")]).then(([accounts,plans,notes])=>({accounts:accounts.map(a=>({id:String(a.id),name:String(a.name),iban_masked:typeof a.iban_masked==="string"?a.iban_masked:null})),plans,notes})).catch(()=>null);
    return {result,extra};
  },[repository,client,userId]);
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
      const {result,extra} = await load();
      if (active.current && request === version.current) {
        setSnapshot(result);
        setExtras(extra??EMPTY_WORKSPACE_EXTRAS);
        if(!extra)setError("Could not load accountant notes and workspace judgements. Debt totals may be incomplete; refresh before relying on them.");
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
  }, [load]);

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
    if (locked.current || stale || signingOut || updateInProgress(updater.state)) return false;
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
      const {result,extra} = await load();
      if (active.current) {
        setSnapshot(result);
        setExtras(extra??EMPTY_WORKSPACE_EXTRAS);
        if(!extra)setError("Could not load accountant notes and workspace judgements. Debt totals may be incomplete; refresh before relying on them.");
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

  const updating = updateInProgress(updater.state) || updater.state.retry === "restart";
  const disabled = busy || stale || signingOut || updating;
  const synced=snapshot?.balance?.bank_balance_at;
  const syncText=synced&&Number.isFinite(Date.parse(synced))?"Bank balance "+new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Stockholm"}).format(new Date(synced)):"Bank balance unavailable";
  return <div className="rd-shell">
    <header className="rd-top">
      <div className="rd-brand"><i aria-hidden="true">M</i>Money Monkeys</div>
      <nav className="rd-tabs" aria-label="Finance navigation">{TABS.map(tab=><button key={tab.id} aria-current={screen===null&&page===tab.id?"page":undefined} disabled={signingOut} onClick={()=>navigate(tab.id)}>{tab.label}</button>)}</nav>
      <div className="rd-top-right"><span className={"rd-sync"+(!synced||stale||snapshot?.balance?.bank_balance_stale?" stale":"")}><i/>{syncText}</span><span>{new Intl.DateTimeFormat("en-GB",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(today+"T00:00:00Z"))}</span>
      <details className="rd-menu" ref={menu}><summary aria-label="Manage finances">Manage ▾</summary><div className="rd-menu-panel">{MANAGEMENT.map(item=><button key={item.id} aria-current={screen===item.id?"page":undefined} disabled={signingOut} onClick={()=>manage(item.id)}>{item.label}</button>)}<button disabled={busy||signingOut} onClick={()=>{if(menu.current)menu.current.open=false;void refresh();}}>Refresh</button>{updater.state.enabled&&<button disabled={updating||updater.state.phase==="checking"} onClick={()=>{if(menu.current)menu.current.open=false;void updater.controller.checkForUpdates(true);}}>Check for updates</button>}<small>Version {updater.state.currentVersion}</small><small>{email}</small><button disabled={busy||signingOut||updating} onClick={onSignOut}>{signingOut?"Signing out…":"Sign out"}</button></div></details></div>
    </header>
    <UpdateBanner updater={updater} blocked={busy||signingOut}/>
    {signOutError&&<p className="rd-status" role="alert">{signOutError}</p>}
    {error&&<p className="rd-status" role="alert">{error}</p>}
    {busy&&<p className="rd-status" role="status">{snapshot?"Updating finances…":"Loading finances…"}</p>}
    {!snapshot&&!busy&&<p className="rd-status">Use Manage → Refresh to load your finances.</p>}
    <main className={screen===null?"":"finance-main rd-management"} aria-busy={busy}>
      {screen!==null&&<div className="finance-header"><button className="secondary" onClick={()=>navigate(page)}>← Back to {TABS.find(t=>t.id===page)?.label}</button><button className="secondary" disabled={busy||signingOut} onClick={()=>void refresh()}>Refresh</button></div>}
      <Suspense fallback={<p className="muted" role="status">Loading screen…</p>}>{snapshot && (screen===null ? <RedesignPages snapshot={snapshot} today={today} extras={extras} page={page} onNavigate={navigate} onManage={manage}/> : screen === "overview"
        ? <OverviewScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "bills"
        ? <BillsScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "cash-flow"
        ? <CashFlowScreen snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} />
        : screen === "forecast"
        ? <ForecastScreen snapshot={snapshot} today={today} onManageIncome={() => manage("income")} />
        : screen === "bank"
        ? <BankScreen client={client} userId={userId} today={today} busy={disabled} run={run} />
        : screen === "planning"
        ? <PlanningScreen client={client} userId={userId} busy={disabled} />
        : screen === "review"
        ? <ReviewScreen client={client} userId={userId} today={today} busy={disabled} run={run} />
        : <CatalogScreen key={screen+":"+editDebtId} section={screen} snapshot={snapshot} repository={repository} today={today} busy={disabled} run={run} initialId={editDebtId} onDebts={()=>navigate("debts")} />)}</Suspense>
    </main>
  </div>;
}
