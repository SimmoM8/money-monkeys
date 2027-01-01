import { useMemo, useState, useRef, useEffect } from "react";
import { checkedAdd, monthBounds, shiftMonth, sumOre, workspaceForecast, workspaceJudgements, workspaceSpending, payoffSelection, buildForecastWhatIfs, applyForecastWhatIfs, buildWorkspaceRollingBalance, buildExpectedVsActual, buildMonthlyBudgetView, buildSavingsForecast, computeMonthlyRollover, pctOfIncome, everydayDailyPace, groupInScope, REGULAR_FIXED_GROUPS, type SpendingGroup, type SpendingScope, type FinanceSnapshot, type WorkspaceExtras, type WorkspaceJudgements, type WorkspaceDebt, buildDebtLedger, debtUpcomingPayments, debtSchedule, planningBalance, type DebtLedgerItem, type Debt, type FinanceRepository } from "@money-monkeys/core";
import { COLORS, dateLabel, monthLabel, money, signed, whole, StepChart, SpendingChart, DebtChart, RollingBalanceChart, ExpectedVsActualChart } from "./charts";
import { BudgetingPage, SavingsPage } from "./SavingsBudgetPages";
import { Hero, Segmented, Stat, Stack, Timeline, Note, Warnings, DebtSummary, type Page, type Navigate } from "./parts";
import { Editor } from "../CatalogScreen";
import { kr, balanceText, paymentAmount, debtName, statusChip, rowTiming, nextText, upcomingText, interestText, paymentProgress, debtGroups, paidEntries, itemType, paymentType, breakdown } from "../../../../../shared/debt-presentation";
import "./redesign.css";

type Props={repository:FinanceRepository;busy:boolean;run:(operation:()=>Promise<void>)=>Promise<boolean>;snapshot:FinanceSnapshot;today:string;extras:WorkspaceExtras;page:Page;onNavigate:Navigate;onManage:(screen:"planning"|"bills"|"cash-flow"|"debts"|"bank"|"income"|"forecast",id?:string)=>void};
type ViewProps=Omit<Props,"page">&{judgements:WorkspaceJudgements};
const homeOptions=[{value:"scheduled",label:"Scheduled"},{value:"rent",label:"+ Rent now"},{value:"csn",label:"If CSN pays"}] as const;
const monthEnd=(today:string,offset=0)=>monthBounds(shiftMonth(today.slice(0,7),offset)).end;
const range=(min:number,max:number)=>min===max?money(min):whole(min).replace(" kr","")+"–"+whole(max);
const hash=()=>new URLSearchParams(location.hash.slice(1));
function useExpanded(){
 const [opened,setOpened]=useState<Set<string>>(()=>new Set(hash().get("open")?[hash().get("open")!]:[]));
 const toggle=(id:string)=>setOpened(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const select=(id:string)=>{setOpened(prev=>new Set([...prev,id]));requestAnimationFrame(()=>{const row=document.getElementById("rd-row-"+id)??Array.from(document.querySelectorAll<HTMLElement>("[data-event-ids]")).find(el=>el.dataset.eventIds?.split("|").includes(id));row?.scrollIntoView({behavior:"smooth",block:"center"});});};
 return {opened,toggle,select};
}
function Home({snapshot,today,extras,judgements,onNavigate,onManage}:ViewProps){
 const [mode,setMode]=useState<"scheduled"|"rent"|"csn">(()=>hash().has("csn")?"csn":hash().has("rent")?"rent":"scheduled");
 const expanded=useExpanded();
 const initial=workspaceForecast(snapshot,today,monthEnd(today,1),judgements,extras,{rent:false,csn:false,small:false});
 const through=initial.payday??monthEnd(today);
 const data=workspaceForecast(snapshot,today,through,judgements,extras,{rent:mode==="rent",csn:mode==="csn",small:false});
 const ledger=buildDebtLedger(snapshot,judgements,today);
 const owedRows=ledger.items.filter(item=>item.status!=="disputed"&&item.status!=="needs_review"&&item.kind!=="family"&&item.remainingOre!==null).map(item=>({id:item.id,name:item.label,detail:item.notes,remainingOre:item.remainingOre!,paidOre:item.paidOre,dueOre:item.nextPayment.amountOre??0,date:item.nextPayment.date,status:"firm" as const,source:item.source==="off"?"off" as const:item.source,items:[],...(item.rationale?{rationale:item.rationale}:{})}));
 const familyRows=ledger.items.filter(item=>item.kind==="family"&&item.remainingOre!==null).map(item=>({id:item.id,name:item.label,detail:item.notes,remainingOre:item.remainingOre!,paidOre:item.paidOre,dueOre:0,date:item.nextPayment.date,status:"family" as const,source:item.source==="off"?"off" as const:item.source,items:[]}));
 const cash=data.cashOre,shortfall=cash===null?null:checkedAdd(data.dueMaxOre,-cash);
 const lowShortfall=cash===null?null:checkedAdd(data.dueMinOre,-cash);
 const headlineShortfall=shortfall===null?null:lowShortfall!==null&&lowShortfall>0&&lowShortfall!==shortfall?range(lowShortfall,shortfall):whole(shortfall);
 const csn=data.scenarios.csn;
 const homeMonth=today.slice(0,7);
 const homeSpending=workspaceSpending(snapshot,homeMonth,judgements);
 const homeBudget=buildMonthlyBudgetView({month:homeMonth,today,budgets:snapshot.monthlyBudgets??[],targets:snapshot.budgetCategoryTargets??[],spending:homeSpending,categories:snapshot.categories});
 const homeEva=buildExpectedVsActual({snapshot,judgements,currentMonth:homeMonth,snapshots:snapshot.forecastMonthlySnapshots??[],monthCount:6});
 const homeRollover=computeMonthlyRollover({expectedVsActual:homeEva,currentMonth:homeMonth,activeGoals:snapshot.savingsGoals??[],debts:snapshot.debts});
 const homeProjection=buildWorkspaceRollingBalance(snapshot,today,extras,1).months[0];
 const homeSavings=buildSavingsForecast({goals:snapshot.savingsGoals??[],monthlyRateOre:homeBudget.hasBudget?homeBudget.plannedSavingsOre:null,incomeOre:homeBudget.incomeOre,rolloverOre:homeRollover.rolloverOre,currentMonth:homeMonth,cashBalanceOre:cash,horizonMonths:12});
 return <div className="rd-main"><section>
 <Hero kicker="Where you stand" control={<Segmented value={mode} options={homeOptions.map(o=>o.value==="rent"?{...o,label:"+ "+monthLabel(today)+" rent",disabled:!data.scenarios.rent.count}:o.value==="csn"?{...o,disabled:!data.scenarios.csn.count}:o)} onChange={setMode} label="Cash scenario"/>}>
 {cash===null?"Your cash balance is not available yet.":shortfall===null?"Your runway is not available yet.":mode==="csn"&&(csn.count>0||data.incomeUpsideOre>0)?<>If income comes in higher, cash <em className="rd-positive">could improve by {whole(data.incomeUpsideOre||csn.maxOre)}</em>.</>:mode==="rent"&&data.scenarios.rent.count>0&&data.lowestBeforePaydayOre!==null?<>With rent included, your lowest projected cash is <em className={data.lowestBeforePaydayOre<0?"rd-negative":"rd-positive"}>{whole(data.lowestBeforePaydayOre)}</em>.</>:shortfall>0?<>You're about <em className="rd-negative rd-nowrap">{headlineShortfall} short</em> {data.payday?"before payday on "+dateLabel(data.payday,"long"):"within this period"}.</>:<>You have about <em className="rd-positive">{whole(-shortfall)}</em> left after recorded commitments{data.payday?" before payday":""}.</>}
 </Hero>
 {data.warnings.length>0&&<p className="rd-review-flag">Provisional · {data.warnings.length} items need review.</p>}<StepChart data={data} today={today} through={through} home csn={mode==="csn"} onSelect={expanded.select}/>
 <div className="rd-strip"><Stat label="Cash now" value={money(cash)} detail={data.balanceStale?"Balance needs review":"Across "+data.accounts.length+" accounts"} pop={data.accounts.length?<>{data.accounts.map((a,i)=><div key={i}><span>{a.name}</span><b>{money(a.amountOre)}</b></div>)}</>:<p>No account breakdown recorded.</p>}/>
 <Stat label={data.payday?"Everything due incl. everyday spending":"Due in this period"} value={range(data.dueMinOre,data.dueMaxOre)} detail="Bills, debts, subscriptions and everyday spending" pop={<p>Includes known payments, subscriptions, everyday spending and recorded optional outflow ranges through {dateLabel(through)}. Unknown amounts are not treated as zero.</p>}/>
 <Stat label={data.payday?"Payday · "+dateLabel(data.payday):"Next payday"} value={data.paydayOre===null?"—":signed(data.paydayOre)} detail={data.payday?`${Math.max(0,Math.round((Date.parse(data.payday)-Date.parse(today))/86400000))} days · ${data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=>e.name.replace("Payday · ","")).join(", ")}`:"No confirmed date"} positive pop={<div>{data.events.filter(e=>e.date===data.payday&&e.amountOre>0).map(e=><p key={e.id}>{e.name} · {money(e.amountOre)}</p>)}{data.incomeUpsideOre>0&&<p>If higher · up to {money(data.incomeUpsideOre)} more</p>}</div>}/>
 <Stat label="If income is higher" value={data.incomeUpsideOre?signed(data.incomeUpsideOre):csn.count?range(csn.minOre,csn.maxOre):"—"} detail={data.incomeUpsideOre?"Upside above the scheduled floor · not counted as cash yet":csn.count?"Optional catch-up · not in the scheduled floor":"No recorded upside"} pop={<p>The scheduled line uses the low end of recorded income ranges. Extra amounts above that floor are shown here.</p>}/></div>
 <Timeline rows={data.points} today={today} opened={expanded.opened} onToggle={expanded.toggle} onManage={()=>onManage("bills")} link={<button className="rd-link" onClick={()=>onNavigate("forecast")}>Open forecast →</button>}/>
 <p className="rd-foot">“Balance after” includes only events on this line. Optional rent, subscriptions and uncertain income are shown separately. Same-day outflows precede income conservatively.</p>
 <Warnings warnings={data.warnings}/>
 </section><aside className="rd-side"><div className="rd-home-budget-card">
  <div className="rd-card-head"><strong>This month&apos;s budget &amp; goals</strong><button className="rd-link-btn" onClick={()=>onNavigate("budget")}>Budget →</button></div>
  {homeBudget.hasBudget ? <div className="rd-home-budget-rows">
    <div><span>Safe to spend per day (everyday budget only, excludes savings)</span><b className={homeBudget.safePerDayOre>=0?"is-pos":"is-neg"}>{whole(homeBudget.safePerDayOre)}/day</b></div>
    {homeProjection?.recorded&&<div><span>Projected account balance at end of {monthLabel(homeMonth)} (includes savings)</span><b>{money(homeProjection.endBalanceOre)}</b></div>}
    <div><span>Savings set aside (stays in your account)</span><b>{whole(homeBudget.plannedSavingsOre)}/mo{pctOfIncome(homeBudget.plannedSavingsOre,homeBudget.incomeOre)!==null?" ("+pctOfIncome(homeBudget.plannedSavingsOre,homeBudget.incomeOre)+"%)":""}</b></div>
    {homeRollover.hasSourceMonth && homeRollover.rolloverOre!==0 && <div><span>Last month rollover</span><b className={homeRollover.rolloverOre>0?"is-pos":"is-neg"}>{homeRollover.rolloverOre>0?"+":""}{whole(homeRollover.rolloverOre)}</b></div>}
    <div><span>Active goals ({homeSavings.activeGoals.length})</span><b>{whole(homeSavings.totalSavedOre)} / {whole(homeSavings.totalTargetOre)} ({homeSavings.overallPct}%)</b></div>
  </div> : <p className="rd-sub-sm">No monthly budget saved yet. Set it in Budget so Home, Goals and Forecast share one set of numbers.</p>}
  <div className="rd-home-budget-foot"><small>Same figures drive Budget, Savings &amp; Forecast.</small><button className="rd-link-btn" onClick={()=>onNavigate("savings")}>Savings →</button></div>
 </div><DebtSummary rows={owedRows} total={ledger.totals.owedOre-ledger.totals.familyOre} family={familyRows} reviewCount={ledger.items.filter(d=>d.status==="needs_review"||d.remainingOre===null).length} onNavigate={onNavigate}/><Note extras={extras} page="home" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside></div>;
}
const scopeOptions = [
  { value: "all", label: "All" },
  { value: "fixed", label: "Regular & Fixed" },
  { value: "everyday", label: "Everyday" },
] as const;

function Spending({ snapshot, today, extras, judgements, onManage }: ViewProps) {
  const current = today.slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(current, i - 5));
  const [month, setMonth] = useState(() =>
    months.includes(hash().get("month") ?? "") ? hash().get("month")! : shiftMonth(current, -1),
  );
  const selected = months.includes(month) ? month : current;
  const [scope, setScope] = useState<SpendingScope>("all");
  const [activeGroup, setActiveGroup] = useState<SpendingGroup | null>(null);
  const [cat, setCat] = useState<string | null>(() => hash().get("cat"));
  const [mode, setMode] = useState<"out" | "in" | "all">("out");

  const stats = useMemo(() => months.map((m) => workspaceSpending(snapshot, m, judgements)), [snapshot, judgements, current]);
  const data = stats.find((m) => m.month === selected)!;
  const prev = useMemo(() => workspaceSpending(snapshot, shiftMonth(selected, -1), judgements), [snapshot, selected, judgements]);

  const isCurrent = selected === current;
  const days = isCurrent ? Number(today.slice(8)) : Number(monthBounds(selected).end.slice(8));
  const prevDays = Number(monthBounds(prev.month).end.slice(8));
  const pace = everydayDailyPace(data, prev, days, prevDays);

  const fixedGroups = data.groups.filter((g) => REGULAR_FIXED_GROUPS.includes(g.name));
  const fixedOre = sumOre(fixedGroups.map((g) => g.amountOre));
  const everydayOre = pace.everydayOre;
  const reviewOre = data.groups.find((g) => g.name === "Needs review")?.amountOre ?? 0;
  const reviewedTotalOre = Math.max(1, fixedOre + everydayOre + reviewOre);
  const fixedPct = Math.round((fixedOre / reviewedTotalOre) * 100);
  const everydayPct = Math.round((everydayOre / reviewedTotalOre) * 100);

  const scopeOutOre = scope === "all" ? data.outOre : scope === "fixed" ? fixedOre : everydayOre;
  const scopeLabel = scope === "all" ? "Money out" : scope === "fixed" ? "Regular & fixed" : "Everyday spending";

  const incomeGroups = [...new Set(data.rows.filter((r) => r.direction === "income").map((r) => r.category))].map((key) => ({
    key,
    label: data.rows.find((r) => r.category === key)?.label ?? key,
    amount: sumOre(data.rows.filter((r) => r.category === key && r.direction === "income").map((r) => r.amountOre)),
  }));

  const selectedCat = data.cats.find((c) => c.key === cat);
  const visible = data.rows.filter((r) => {
    if (mode !== "all" && r.direction !== (mode === "out" ? "expense" : "income")) return false;
    if (r.direction === "expense") {
      if (!groupInScope(r.group, scope)) return false;
      if (activeGroup && r.group !== activeGroup) return false;
      if (cat && r.category !== cat) return false;
    } else if (cat || activeGroup) {
      return false;
    }
    return true;
  });
  const dates = [...new Set(visible.map((r) => r.date))];
  const top = [...data.groups].sort((a, b) => b.amountOre - a.amountOre)[0];
  const everydayCats = data.cats.filter((c) => c.group === "Everyday");

  const selectMonth = (value: string) => {
    setMonth(value);
    setCat(null);
    setActiveGroup(null);
  };
  const selectScope = (next: SpendingScope) => {
    setScope(next);
    if (activeGroup && !groupInScope(activeGroup, next)) setActiveGroup(null);
    if (cat) {
      const c = data.cats.find((item) => item.key === cat);
      if (c && !groupInScope(c.group, next)) setCat(null);
    }
  };
  const pickGroup = (g: SpendingGroup) => {
    setCat(null);
    setActiveGroup((prevGroup) => (prevGroup === g ? null : g));
    setMode("out");
  };
  const pickCat = (key: string) => {
    setActiveGroup(null);
    setCat((prevCat) => (prevCat === key ? null : key));
    setMode("out");
  };
  const clearFilters = () => {
    setCat(null);
    setActiveGroup(null);
  };

  const paceDiffText =
    isCurrent && days < 3
      ? "Early in " + monthLabel(selected)
      : pace.prevDailyOre > 0 && pace.changePct !== null
        ? "vs. " + whole(pace.prevDailyOre) + "/day in " + monthLabel(prev.month, "short") + " (" + (pace.changePct > 0 ? "+" : "") + String(pace.changePct).replace("-", "−") + "%)"
        : "No everyday spend in " + monthLabel(prev.month, "short");

  const sidebarGroups = data.groups.filter((g) => groupInScope(g.name, scope));
  const activeFilterLabel = selectedCat?.label ?? activeGroup ?? null;

  return (
    <div className="rd-main">
      <section>
        <Hero
          kicker={"Spending · " + monthLabel(selected) + (isCurrent ? " so far" : "")}
          control={
            <div className="rd-hero-controls">
              <Segmented value={scope} options={scopeOptions} onChange={selectScope} label="Spending scope" />
              <Segmented
                value={selected}
                options={months.map((m) => ({ value: m, label: monthLabel(m, "short") }))}
                onChange={selectMonth}
                label="Month"
              />
            </div>
          }
        >
          In {monthLabel(selected)}
          {isCurrent ? " so far" : ""}, {whole(scopeOutOre)} went{" "}
          {scope === "fixed"
            ? "to regular & fixed costs"
            : scope === "everyday"
              ? "to everyday spending"
              : "out" + (top && top.amountOre > data.outOre / 2 && top.name !== "Needs review" ? ", mostly " + top.name.toLowerCase() : "")}
          .
        </Hero>
        {data.unresolvedCount > 0 && (
          <p className="rd-review-flag">Incomplete · {data.unresolvedCount} movements or group assignments need review.</p>
        )}

        <div className="rd-strip">
          <Stat
            label={scopeLabel}
            value={money(scopeOutOre)}
            detail={
              scope === "all"
                ? data.unresolvedCount
                  ? "Reviewed cash activity · incomplete"
                  : "Confirmed transfers excluded"
                : Math.round((scopeOutOre / Math.max(1, data.outOre)) * 100) + "% of reviewed outflows"
            }
          />
          <Stat
            label="Everyday daily pace"
            value={whole(pace.dailyOre) + "/day"}
            detail={paceDiffText}
          />
          <Stat
            label="Fixed vs. Everyday"
            value={fixedPct + "% · " + everydayPct + "%"}
            detail={whole(fixedOre) + " fixed · " + whole(everydayOre) + " everyday"}
          />
          <Stat
            label="Money in"
            value={signed(data.inOre)}
            positive
            detail={
              incomeGroups.length
                ? incomeGroups.map((g) => (
                    <span className="rd-block" key={g.key}>
                      {whole(g.amount)} {g.label}
                    </span>
                  ))
                : "No recorded income"
            }
          />
        </div>

        <div className="rd-split-wrap" aria-label="Regular and fixed vs everyday spending split">
          <div className="rd-split-bar" role="img" aria-label={"Regular & Fixed " + fixedPct + "%, Everyday " + everydayPct + "%"}>
            {fixedOre > 0 && <span className="rd-split-fixed" style={{ flexGrow: fixedOre }} />}
            {everydayOre > 0 && <span className="rd-split-everyday" style={{ flexGrow: everydayOre }} />}
            {reviewOre > 0 && <span className="rd-split-review" style={{ flexGrow: reviewOre }} />}
          </div>
          <div className="rd-split-grid">
            <div className={"rd-split-card" + (scope === "fixed" ? " active" : "")}>
              <div className="rd-split-head">
                <button className="rd-split-title" onClick={() => selectScope(scope === "fixed" ? "all" : "fixed")}>
                  <i className="rd-dot-fixed" />
                  <span>Regular &amp; Fixed</span>
                  <small>{fixedPct}% of outflows</small>
                </button>
                <strong>{money(fixedOre)}</strong>
              </div>
              <div className="rd-split-rows">
                {fixedGroups.map((g) => {
                  const pct = fixedOre > 0 ? Math.round((g.amountOre / fixedOre) * 100) : 0;
                  const isActive = activeGroup === g.name;
                  return (
                    <button
                      key={g.name}
                      className={"rd-split-row" + (isActive ? " selected" : "")}
                      aria-pressed={isActive}
                      onClick={() => pickGroup(g.name)}
                    >
                      <span>{g.name}</span>
                      <span className="rd-split-mini">
                        <i style={{ width: Math.min(100, pct) + "%" }} />
                      </span>
                      <b>{whole(g.amountOre)}</b>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={"rd-split-card" + (scope === "everyday" ? " active" : "")}>
              <div className="rd-split-head">
                <button className="rd-split-title" onClick={() => selectScope(scope === "everyday" ? "all" : "everyday")}>
                  <i className="rd-dot-everyday" />
                  <span>Everyday &amp; Flexible</span>
                  <small>{whole(pace.dailyOre)}/day · {paceDiffText}</small>
                </button>
                <strong>{money(everydayOre)}</strong>
              </div>
              <div className="rd-split-rows">
                {everydayCats.slice(0, 4).map((c) => {
                  const pct = everydayOre > 0 ? Math.round((c.amountOre / everydayOre) * 100) : 0;
                  const isActive = cat === c.key;
                  return (
                    <button
                      key={c.key}
                      className={"rd-split-row" + (isActive ? " selected" : "")}
                      aria-pressed={isActive}
                      onClick={() => pickCat(c.key)}
                    >
                      <span>{c.label}</span>
                      <span className="rd-split-mini rd-split-mini-ev">
                        <i style={{ width: Math.min(100, pct) + "%" }} />
                      </span>
                      <b>{whole(c.amountOre)}</b>
                    </button>
                  );
                })}
                {everydayCats.length === 0 && <p className="rd-foot">No everyday spending recorded in {monthLabel(selected)}.</p>}
              </div>
            </div>
          </div>
          {reviewOre > 0 && (
            <p className="rd-split-review-note">
              {money(reviewOre)} is flagged as <b>Needs review</b> and is kept separate from Fixed and Everyday until classified.
            </p>
          )}
        </div>

        <SpendingChart
          months={stats}
          selected={selected}
          current={current}
          onSelect={selectMonth}
          scope={scope}
          activeGroup={activeGroup}
          activeCat={cat}
        />

        <div className="rd-listhead rd-spending-head">
          <h2>
            {activeFilterLabel ? activeFilterLabel : scope === "fixed" ? "Regular & fixed transactions" : scope === "everyday" ? "Everyday transactions" : "Transactions"} in{" "}
            {monthLabel(selected)}
          </h2>
          <Segmented
            value={mode}
            options={[
              { value: "out", label: "Money out" },
              { value: "in", label: "Money in" },
              { value: "all", label: "All" },
            ] as const}
            onChange={setMode}
            label="Transaction direction"
          />
          {activeFilterLabel && (
            <button className="rd-filter-pill" onClick={clearFilters}>
              {activeFilterLabel} ×
            </button>
          )}
          <span className="rd-head-spacer" />
        </div>

        <div>
          {dates.map((date) => {
            const rows = visible.filter((r) => r.date === date);
            return (
              <div className="rd-day" key={date}>
                <div>
                  {dateLabel(date)}
                  <small>
                    {new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"))} ·{" "}
                    {signed(sumOre(rows.map((r) => (r.direction === "income" ? r.amountOre : -r.amountOre))))}
                  </small>
                </div>
                <div>
                  {rows.map((r) => (
                    <div className="rd-tx" key={r.id}>
                      <span>
                        {r.name}
                        {r.note && <small>{r.note}</small>}
                      </span>
                      <span className="rd-tx-cat">
                        <i style={{ background: COLORS[data.groups.findIndex((g) => g.name === r.group)] }} />
                        {r.label}
                      </span>
                      <strong className={r.direction === "income" || r.amountOre < 0 ? "rd-positive" : ""}>
                        {signed(r.direction === "income" ? r.amountOre : -r.amountOre)}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {!visible.length && <p className="rd-foot">Nothing here for this filter.</p>}
        </div>

        <p className="rd-foot">
          {data.transferCount} confirmed transfer entries ({money(data.transfersOre)} moved out) and {money(data.settlementsOre)} in recorded
          obligation settlements are separate from economic spending. Cash activity counts each cash-side payment once; true economic spend:{" "}
          {money(data.trueSpendOre)}.
        </p>
        <Warnings
          warnings={[
            ...data.warnings,
            ...(data.unresolvedCount > 0
              ? [
                  "Review movements: " +
                    money(data.unresolvedExpenseOre) +
                    " out / " +
                    money(data.unresolvedIncomeOre) +
                    " in. These amounts may include ungrouped payments already shown above.",
                ]
              : []),
            ...(snapshot.undatedObligationLines?.length
              ? [snapshot.undatedObligationLines.length + " obligation lines have no reliable purchase date and are omitted from monthly spending."]
              : []),
          ]}
        />
      </section>

      <aside className="rd-side">
        <h2>Where it went</h2>
        <div className="rd-big">{money(scopeOutOre)}</div>
        <p className="rd-kicker">
          {scope === "all" ? "Reviewed cash out" : scope === "fixed" ? "Regular & fixed" : "Everyday"} in {monthLabel(selected)}
          {data.unresolvedCount ? " · incomplete" : ""}
        </p>
        <Stack
          rows={sidebarGroups.map((g) => ({
            id: g.name,
            label: g.name,
            amountOre: g.amountOre,
            color: COLORS[data.groups.findIndex((x) => x.name === g.name)]!,
          }))}
          onSelect={(id) => pickGroup(id as SpendingGroup)}
        />
        {sidebarGroups.map((g) => {
          const colorIdx = data.groups.findIndex((x) => x.name === g.name);
          const cats = data.cats.filter((c) => c.group === g.name);
          return (
            cats.length > 0 && (
              <div key={g.name}>
                {!(cats.length === 1 && (cats[0]?.label === g.name || g.name === "Debt repayments")) && (
                  <button
                    className={"rd-group-heading rd-group-btn" + (activeGroup === g.name ? " selected" : "")}
                    aria-pressed={activeGroup === g.name}
                    onClick={() => pickGroup(g.name)}
                  >
                    <b>{g.name}</b>
                    <span>{money(g.amountOre)}</span>
                  </button>
                )}
                {cats.map((c) => (
                  <button
                    key={c.key}
                    className={
                      "rd-category" +
                      (cat === c.key ? " selected" : "") +
                      ((cat && cat !== c.key) || (activeGroup && activeGroup !== g.name) ? " dim" : "")
                    }
                    aria-pressed={cat === c.key}
                    onClick={() => pickCat(c.key)}
                  >
                    <span>
                      <i style={{ background: COLORS[colorIdx] }} />
                      {c.label}
                      <b>{money(c.amountOre)}</b>
                    </span>
                    <svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true">
                      <rect width="100" height="2" rx="1" fill="#eef0f3" />
                      <rect
                        width={Math.min(100, Math.max(0, (c.amountOre / (scopeOutOre || 1)) * 100))}
                        height="2"
                        rx="1"
                        fill={COLORS[colorIdx]}
                      />
                    </svg>
                    <small>
                      {c.count} {c.count === 1 ? "entry" : "entries"} · {Math.round((c.amountOre / (scopeOutOre || 1)) * 100)}%
                    </small>
                  </button>
                ))}
              </div>
            )
          );
        })}
        <Note extras={extras} page="spending" month={selected} onManage={() => onManage("planning")} />
      </aside>
    </div>
  );
}

const horizonOptions = [
  { value: "1", label: "1M" },
  { value: "2", label: "2M" },
  { value: "3", label: "3M" },
  { value: "4", label: "4M" },
  { value: "5", label: "5M" },
  { value: "6", label: "6M" },
] as const;
type HorizonKey = (typeof horizonOptions)[number]["value"];

const forecastTabOptions = [
  { value: "detailed", label: "Detailed 1–6 months" },
  { value: "12m", label: "12-month balance" },
  { value: "actual", label: "Expected vs. Actual" },
] as const;
type ForecastTab = (typeof forecastTabOptions)[number]["value"];

function Forecast({ snapshot, today, extras, judgements, onManage }: ViewProps) {
  const [tab, setTab] = useState<ForecastTab>(() => {
    const t = hash().get("tab");
    if (t === "12m" || t === "actual" || t === "detailed") return t;
    return "detailed";
  });
  const [horizon, setHorizon] = useState<HorizonKey>(() => {
    const r = hash().get("range");
    if (r === "1" || r === "2" || r === "3" || r === "4" || r === "5" || r === "6") return r;
    if (r === "jan") return "2";
    return "2";
  });
  const [activeWhatIfs, setActiveWhatIfs] = useState<Set<string>>(() => new Set());
  const expanded = useExpanded();
  const monthsCount = Number(horizon);
  const through = monthEnd(today, monthsCount - 1);

  const baseData = useMemo(
    () => workspaceForecast(snapshot, today, through, judgements, extras, { rent: false, csn: false, small: false }),
    [snapshot, today, through, judgements, extras],
  );
  const whatIfs = useMemo(() => buildForecastWhatIfs(baseData), [baseData]);
  const data = useMemo(() => applyForecastWhatIfs(baseData, whatIfs, activeWhatIfs), [baseData, whatIfs, activeWhatIfs]);

  const currentMonthEnd = useMemo(() => {
    const cmBase = workspaceForecast(snapshot, today, monthEnd(today), judgements, extras, { rent: false, csn: false, small: false });
    const cmWhatIfs = buildForecastWhatIfs(cmBase);
    return applyForecastWhatIfs(cmBase, cmWhatIfs, activeWhatIfs).endOre;
  }, [snapshot, today, judgements, extras, activeWhatIfs]);

  const expectedActual = useMemo(
    () =>
      buildExpectedVsActual({
        snapshot,
        judgements,
        currentMonth: today.slice(0, 7),
        snapshots: snapshot.forecastMonthlySnapshots ?? [],
        monthCount: 6,
      }),
    [snapshot, judgements, today],
  );

  const fcRollover = useMemo(
    () =>
      computeMonthlyRollover({
        expectedVsActual: expectedActual,
        currentMonth: today.slice(0, 7),
        activeGoals: snapshot.savingsGoals ?? [],
        debts: snapshot.debts,
      }),
    [expectedActual, today, snapshot.savingsGoals, snapshot.debts],
  );

  const fcBudget = useMemo(
    () =>
      buildMonthlyBudgetView({
        month: today.slice(0, 7),
        today,
        budgets: snapshot.monthlyBudgets ?? [],
        targets: snapshot.budgetCategoryTargets ?? [],
        spending: workspaceSpending(snapshot, today.slice(0, 7), judgements),
        categories: snapshot.categories,
      }),
    [snapshot, today, judgements],
  );

  const rolling12 = useMemo(
    () => buildWorkspaceRollingBalance(snapshot, today, extras, 12),
    [snapshot, today, extras],
  );
  const [selected12m, setSelected12m] = useState<string | null>(null);
  const active12mMonth =
    rolling12.months.find((m) => m.yearMonth === selected12m) ??
    rolling12.months.find((m) => m.recorded) ??
    rolling12.months[0] ??
    null;


  const [selectedActual, setSelectedActual] = useState<string | null>(null);
  const activeActualMonth =
    expectedActual.months.find((m) => m.yearMonth === selectedActual) ??
    [...expectedActual.months].reverse().find((m) => m.hasBaseline) ??
    expectedActual.months.at(-1) ??
    null;

  const end = data.endOre;
  const toggleWhatIf = (id: string) =>
    setActiveWhatIfs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const subTabs = (
    <div className="rd-subtabs-bar">
      <Segmented value={tab} options={forecastTabOptions} onChange={setTab} label="Forecast view" />
    </div>
  );

  if (tab === "12m") {
    const maxFlow = Math.max(
      100,
      ...rolling12.months.flatMap((m) => [m.expectedInOre ?? 0, m.expectedOutOre ?? 0]),
    );
    const end12 = rolling12.endBalanceOre;
    const lastYm = rolling12.months.at(-1)?.yearMonth ?? rolling12.startMonth;
    return (
      <div className="rd-main">
        <section>
          {subTabs}
          <Hero kicker={"12-month rolling balance · " + monthLabel(rolling12.startMonth, "short") + " " + rolling12.startMonth.slice(0, 4) + " – " + monthLabel(lastYm, "short") + " " + lastYm.slice(0, 4)}>
            {rolling12.recordedCount === 0 ? (
              "No 12-month rolling plan recorded yet."
            ) : end12 === null ? (
              "Set a starting cash balance to roll the 12-month plan forward."
            ) : end12 < 0 ? (
              <>
                After 12 months, balance rolls to <em className="rd-negative rd-nowrap">{whole(-end12)}</em> below zero.
              </>
            ) : (
              <>
                After 12 months, balance rolls to about <em className="rd-positive rd-nowrap">{whole(end12)}</em>.
              </>
            )}
          </Hero>

          {rolling12.missingCount > 0 && (
            <p className="rd-review-flag">
              {rolling12.recordedCount === 0
                ? "Waiting for Accountant to record the 12-month plan via mm forecast-plan set. Unrecorded months are not fabricated."
                : rolling12.missingCount + " of 12 months do not have a recorded plan yet and carry the prior balance forward."}
            </p>
          )}

          <div className="rd-strip">
            <Stat
              label="Starting balance"
              value={money(rolling12.startBalanceOre)}
              detail={"Anchored at " + dateLabel(today)}
            />
            <Stat
              label="Planned 12M net"
              value={rolling12.recordedCount ? signed(rolling12.totalNetOre) : "—"}
              positive={rolling12.totalNetOre > 0}
              detail={rolling12.recordedCount ? "+" + whole(rolling12.totalInOre) + " in · −" + whole(rolling12.totalOutOre) + " out" : "No months recorded"}
            />
            <Stat
              label="Lowest month"
              value={money(rolling12.lowestEndBalanceOre)}
              detail={rolling12.lowestMonth ? monthLabel(rolling12.lowestMonth) + " " + rolling12.lowestMonth.slice(0, 4) : "—"}
            />
            <Stat
              label="Plan coverage"
              value={rolling12.recordedCount + " / " + rolling12.months.length}
              detail={rolling12.negativeMonths.length ? rolling12.negativeMonths.length + " month" + (rolling12.negativeMonths.length === 1 ? "" : "s") + " below zero" : "Months with recorded plan"}
            />
          </div>

          <RollingBalanceChart
            data={rolling12}
            selectedMonth={active12mMonth?.yearMonth ?? null}
            onSelect={setSelected12m}
          />

          <div className="rd-listhead">
            <h2>Month by month (rolling forward)</h2>
            <span className="rd-head-spacer" />
          </div>
          <div className="rd-month-list">
            {rolling12.months.map((m) => {
              const isSelected = active12mMonth?.yearMonth === m.yearMonth;
              return (
                <button
                  key={m.yearMonth}
                  className={"rd-month-row" + (isSelected ? " selected" : "") + (!m.recorded ? " is-missing" : "")}
                  aria-pressed={isSelected}
                  onClick={() => setSelected12m(m.yearMonth)}
                >
                  <span className="rd-month-name">
                    <b>{monthLabel(m.yearMonth, "short")} {m.yearMonth.slice(0, 4)}</b>
                    <small>{m.recorded ? (m.source === "budget" ? "Monthly budget" : "Forecast plan") + (m.source === "budget" ? " · Savings set aside " + whole(m.plannedSavingsOre) : "") + (m.note ? " · " + m.note : "") : "Not recorded yet"}</small>
                  </span>
                  <span className="rd-month-bars" aria-hidden="true">
                    {m.recorded ? (
                      <>
                        <span className="rd-bar-in" style={{ width: Math.min(100, ((m.expectedInOre ?? 0) / maxFlow) * 100) + "%" }} />
                        <span className="rd-bar-out" style={{ width: Math.min(100, ((m.expectedOutOre ?? 0) / maxFlow) * 100) + "%" }} />
                      </>
                    ) : (
                      <span className="rd-bar-empty" />
                    )}
                  </span>
                  <span className={"rd-month-net " + (m.netOre !== null ? (m.netOre >= 0 ? "rd-positive" : "rd-negative") : "")}>
                    {m.netOre !== null ? signed(m.netOre) : "—"}
                  </span>
                  <strong className={m.endBalanceOre !== null && m.endBalanceOre < 0 ? "rd-negative" : ""}>
                    {money(m.endBalanceOre)}
                  </strong>
                </button>
              );
            })}
          </div>
        </section>

        <aside className="rd-side">
          {active12mMonth && (
            <div className="rd-drill-card">
              <div className="rd-side-head">
                <h2>{monthLabel(active12mMonth.yearMonth)} {active12mMonth.yearMonth.slice(0, 4)}</h2>
                <span className={"rd-pill-badge" + (active12mMonth.recorded ? "" : " is-muted")}>
                  {active12mMonth.recorded ? (active12mMonth.source === "budget" ? "Monthly budget" : "Forecast plan") : "Not recorded"}
                </span>
              </div>
              <div className="rd-results">
                <div><span>Start balance</span><b>{money(active12mMonth.startBalanceOre)}</b></div>
                <div><span>Expected in</span><b className="rd-positive">{active12mMonth.expectedInOre !== null ? "+" + money(active12mMonth.expectedInOre) : "—"}</b></div>
                <div><span>Expected spending (excludes savings set aside)</span><b>{active12mMonth.expectedOutOre !== null ? "−" + money(active12mMonth.expectedOutOre) : "—"}</b></div>
                <div>
                  <span>Monthly net</span>
                  <b className={active12mMonth.netOre !== null ? (active12mMonth.netOre >= 0 ? "rd-positive" : "rd-negative") : ""}>
                    {active12mMonth.netOre !== null ? signed(active12mMonth.netOre) : "—"}
                  </b>
                </div>
                <div>
                  <span>Account balance at month end (includes savings)</span>
                  <b className={active12mMonth.endBalanceOre !== null ? (active12mMonth.endBalanceOre < 0 ? "rd-negative" : "rd-positive") : ""}>
                    {money(active12mMonth.endBalanceOre)}
                  </b>
                </div>
                <div>
                  <span>Savings set aside this month (stays in account)</span>
                  <b>{active12mMonth.source === "budget" ? money(active12mMonth.plannedSavingsOre) : "Not recorded in this forecast"}</b>
                </div>
                <div>
                  <span>Account balance minus projected savings set aside since {monthLabel(rolling12.startMonth, "short")}</span>
                  <b>{money(active12mMonth.endBalanceExcludingSavingsOre ?? null)}</b>
                </div>
              </div>
              {active12mMonth.recorded ? (
                <div className="rd-drill-notes">
                  {active12mMonth.note && <p>{active12mMonth.note}</p>}
                  {active12mMonth.rationale && <small>Rationale: {active12mMonth.rationale}</small>}
                </div>
              ) : (
                <p className="rd-foot">No plan recorded for this month yet. Accountant can add it with <code>mm forecast-plan set</code>.</p>
              )}
            </div>
          )}
          {fcBudget.hasBudget && <div className="rd-home-budget-card">
    <div className="rd-card-head"><strong>Monthly budget savings</strong></div>
    <div className="rd-home-budget-rows">
      <div><span>Savings set aside (stays in your account)</span><b>{whole(fcBudget.plannedSavingsOre)}/mo{pctOfIncome(fcBudget.plannedSavingsOre,fcBudget.incomeOre)!==null?" ("+pctOfIncome(fcBudget.plannedSavingsOre,fcBudget.incomeOre)+"%)":""}</b></div>
      {fcRollover.hasSourceMonth && fcRollover.rolloverOre!==0 && <div><span>Carried rollover</span><b className={fcRollover.rolloverOre>0?"is-pos":"is-neg"}>{fcRollover.rolloverOre>0?"+":""}{whole(fcRollover.rolloverOre)}</b></div>}
    </div>
    <small className="rd-muted-sm">From {fcBudget.budgetMonth} monthly budget. Savings remain in the projected account balance.</small>
  </div>}<Note extras={extras} page="forecast" month={today.slice(0, 7)} onManage={() => onManage("planning")} />
        </aside>
      </div>
    );
  }

  if (tab === "actual") {
    const netVar = expectedActual.totalNetVarianceOre;
    return (
      <div className="rd-main">
        <section>
          {subTabs}
          <Hero kicker={"Expected vs. Actual · Completed months"}>
            {expectedActual.lockedCount === 0 ? (
              "No completed months have a saved forecast yet."
            ) : netVar >= 0 ? (
              <>
                Across {expectedActual.lockedCount} locked {expectedActual.lockedCount === 1 ? "month" : "months"}, you saved{" "}
                <em className="rd-positive rd-nowrap">{signed(netVar)}</em> vs. expectation.
              </>
            ) : (
              <>
                Across {expectedActual.lockedCount} locked {expectedActual.lockedCount === 1 ? "month" : "months"}, results trailed plan by{" "}
                <em className="rd-negative rd-nowrap">{whole(-netVar)}</em>.
              </>
            )}
          </Hero>

          {expectedActual.missingBaselineCount > 0 && (
            <p className="rd-review-flag">
              {expectedActual.lockedCount === 0
                ? "Lock monthly expectations via mm forecast-snapshot lock so completed months preserve what was expected before actuals landed."
                : expectedActual.missingBaselineCount + " completed month" + (expectedActual.missingBaselineCount === 1 ? " has" : "s have") + " no saved forecast and are marked honestly below."}
            </p>
          )}

          <div className="rd-strip">
            <Stat
              label="Total net variance"
              value={expectedActual.lockedCount ? signed(netVar) : "—"}
              positive={expectedActual.lockedCount > 0 && netVar >= 0}
              detail={expectedActual.lockedCount ? (netVar >= 0 ? "Saved / surplus vs. plan" : "Shortfall vs. plan") : "No saved forecasts"}
            />
            <Stat
              label="Months vs. plan"
              value={expectedActual.lockedCount ? expectedActual.surplusMonths + " ahead · " + expectedActual.shortfallMonths + " behind" : "—"}
              detail="Completed months with saved forecast"
            />
            <Stat
              label="Saved forecasts"
              value={expectedActual.lockedCount + " / " + expectedActual.months.length}
              detail="Preserved before actuals"
            />
            <Stat
              label="Avg actual net"
              value={signed(expectedActual.avgActualNetOre)}
              positive={expectedActual.avgActualNetOre > 0}
              detail={"Across " + expectedActual.months.length + " completed months"}
            />
          </div>

          <ExpectedVsActualChart
            data={expectedActual}
            selectedMonth={activeActualMonth?.yearMonth ?? null}
            onSelect={setSelectedActual}
          />

          <div className="rd-listhead">
            <h2>Completed months</h2>
            <span className="rd-head-spacer" />
          </div>
          <div className="rd-month-list">
            {[...expectedActual.months].reverse().map((m) => {
              const isSelected = activeActualMonth?.yearMonth === m.yearMonth;
              return (
                <button
                  key={m.yearMonth}
                  className={"rd-month-row rd-actual-row" + (isSelected ? " selected" : "") + (!m.hasBaseline ? " is-missing" : "")}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedActual(m.yearMonth)}
                >
                  <span className="rd-month-name">
                    <b>{monthLabel(m.yearMonth, "short")} {m.yearMonth.slice(0, 4)}</b>
                    <small>{m.hasBaseline ? "Expected net " + signed(m.expectedNetOre ?? 0) : "No saved forecast"}</small>
                  </span>
                  <span className="rd-actual-val">
                    <small>Actual net</small>
                    <b className={m.actualNetOre >= 0 ? "rd-positive" : "rd-negative"}>{signed(m.actualNetOre)}</b>
                  </span>
                  <span
                    className={
                      "rd-var-pill" +
                      (!m.hasBaseline
                        ? " is-muted"
                        : (m.netVarianceOre ?? 0) >= 0
                          ? " is-pos"
                          : " is-neg")
                    }
                  >
                    {!m.hasBaseline
                      ? "No saved forecast"
                      : (m.netVarianceOre ?? 0) >= 0
                        ? "Saved " + signed(m.netVarianceOre ?? 0)
                        : "Shortfall " + signed(m.netVarianceOre ?? 0)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <aside className="rd-side">
          {activeActualMonth && (
            <div className="rd-drill-card">
              <div className="rd-side-head">
                <h2>{monthLabel(activeActualMonth.yearMonth)} {activeActualMonth.yearMonth.slice(0, 4)}</h2>
                <span
                  className={
                    "rd-var-pill" +
                    (!activeActualMonth.hasBaseline
                      ? " is-muted"
                      : (activeActualMonth.netVarianceOre ?? 0) >= 0
                        ? " is-pos"
                        : " is-neg")
                  }
                >
                  {!activeActualMonth.hasBaseline
                    ? "No saved forecast"
                    : (activeActualMonth.netVarianceOre ?? 0) >= 0
                      ? "Saved " + signed(activeActualMonth.netVarianceOre ?? 0)
                      : "Shortfall " + signed(activeActualMonth.netVarianceOre ?? 0)}
                </span>
              </div>

              <div className="rd-compare-split">
                <div>
                  <span className="rd-kicker">Expected (locked)</span>
                  <div className="rd-results">
                    <div><span>In</span><b>{activeActualMonth.expectedInOre !== null ? "+" + whole(activeActualMonth.expectedInOre) : "—"}</b></div>
                    <div><span>Out</span><b>{activeActualMonth.expectedOutOre !== null ? "−" + whole(activeActualMonth.expectedOutOre) : "—"}</b></div>
                    <div><span>Net</span><b>{activeActualMonth.expectedNetOre !== null ? signed(activeActualMonth.expectedNetOre) : "—"}</b></div>
                  </div>
                </div>
                <div>
                  <span className="rd-kicker">Actual (booked)</span>
                  <div className="rd-results">
                    <div><span>In</span><b className="rd-positive">+{whole(activeActualMonth.actualInOre)}</b></div>
                    <div><span>Out</span><b>−{whole(activeActualMonth.actualOutOre)}</b></div>
                    <div>
                      <span>Net</span>
                      <b className={activeActualMonth.actualNetOre >= 0 ? "rd-positive" : "rd-negative"}>
                        {signed(activeActualMonth.actualNetOre)}
                      </b>
                    </div>
                  </div>
                </div>
              </div>

              {activeActualMonth.hasBaseline ? (
                <div className="rd-drill-notes">
                  {activeActualMonth.note && <p>{activeActualMonth.note}</p>}
                  {activeActualMonth.rationale && <small>Rationale: {activeActualMonth.rationale}</small>}
                  {activeActualMonth.lockedAt && (
                    <small>
                      Locked{" "}
                      {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Stockholm" }).format(
                        new Date(activeActualMonth.lockedAt),
                      )}
                    </small>
                  )}
                </div>
              ) : (
                <p className="rd-foot">
                  No forecast snapshot was saved for this month. Lock future months with <code>mm forecast-snapshot lock</code>.
                </p>
              )}
              {activeActualMonth.unresolvedCount > 0 && (
                <p className="rd-review-flag">{activeActualMonth.unresolvedCount} movements in this month still need review.</p>
              )}
            </div>
          )}
          <Note extras={extras} page="forecast" month={today.slice(0, 7)} onManage={() => onManage("planning")} />
        </aside>
      </div>
    );
  }

  return (
    <div className="rd-main">
      <section>
        {subTabs}
        <Hero
          kicker={"Forecast · " + dateLabel(today) + " to " + dateLabel(through)}
          control={<Segmented value={horizon} options={horizonOptions} onChange={setHorizon} label="Forecast horizon (months)" />}
        >
          {end === null ? (
            "Cash balance is needed for your forecast."
          ) : end < 0 ? (
            <>
              {monthLabel(through)} ends about <em className="rd-negative rd-nowrap">{whole(-end)}</em> below zero
              {data.activeCount > 0 ? " in this what-if" : ""}.
            </>
          ) : (
            <>
              {monthLabel(through)} ends with about <em className="rd-positive rd-nowrap">{whole(end)}</em>{" "}
              {data.activeCount > 0 ? "in this what-if" : "on the scheduled line"}.
            </>
          )}
        </Hero>

        {data.activeCount > 0 && (
          <div className="rd-whatif-banner">
            <span>
              What-if active ({data.activeCount}) ·{" "}
              <strong className={data.endDeltaOre >= 0 ? "rd-positive" : "rd-negative"}>{signed(data.endDeltaOre)}</strong> vs. current plan
            </span>
            <button className="rd-link" onClick={() => setActiveWhatIfs(new Set())}>
              Reset
            </button>
          </div>
        )}
        {data.warnings.length > 0 && <p className="rd-review-flag">Provisional · {data.warnings.length} items need review.</p>}

        <StepChart data={data} today={today} through={through} csn={false} onSelect={expanded.select} />
        {monthsCount > 1 && (
          <p className="rd-foot">
            Future months include only recorded recurring bills, subscriptions, debt schedules, income, and accountant assumptions through{" "}
            {dateLabel(through)}.
          </p>
        )}
        <Timeline rows={data.points} today={today} opened={expanded.opened} onToggle={expanded.toggle} onManage={() => onManage("bills")} header="Day by day" groupEnd />
        <Warnings warnings={data.warnings} />
      </section>

      <aside className="rd-side">
        <div className="rd-side-head">
          <h2>What if…</h2>
          {data.activeCount > 0 && (
            <button className="rd-link" onClick={() => setActiveWhatIfs(new Set())}>
              Reset
            </button>
          )}
        </div>
        {whatIfs.length > 0 ? (
          whatIfs.map((w) => {
            const on = activeWhatIfs.has(w.id);
            const deltaText =
              w.minDeltaOre === w.maxDeltaOre
                ? signed(w.maxDeltaOre)
                : (w.maxDeltaOre >= 0 ? "+" : "−") + range(Math.abs(w.minDeltaOre), Math.abs(w.maxDeltaOre));
            return (
              <button
                key={w.id}
                className={"rd-switch-row" + (on ? " is-on" : "")}
                role="switch"
                aria-checked={on}
                onClick={() => toggleWhatIf(w.id)}
              >
                <span>
                  {w.label}
                  <small>{w.detail}</small>
                </span>
                <b className={w.maxDeltaOre > 0 ? "rd-positive" : w.maxDeltaOre < 0 ? "rd-negative" : ""}>{deltaText}</b>
                <span className={"rd-toggle" + (on ? " on" : "")} />
              </button>
            );
          })
        ) : (
          <p className="rd-foot">No optional scenarios or deferrable items recorded in this horizon.</p>
        )}

        <div className="rd-results">
          {[
            { label: "Lowest before payday", amount: data.lowestBeforePaydayOre },
            { label: "After payday" + (data.payday ? " · " + dateLabel(data.payday) : ""), amount: data.afterPaydayOre },
            { label: dateLabel(monthEnd(today)), amount: currentMonthEnd },
            ...(monthsCount > 1 ? [{ label: dateLabel(through), amount: end }] : []),
          ].map((r) => (
            <div key={r.label}>
              <span>{r.label}</span>
              <b className={r.amount !== null && r.amount < 0 ? "rd-negative" : r.amount !== null && r.amount > 0 ? "rd-positive" : ""}>
                {money(r.amount)}
              </b>
            </div>
          ))}
        </div>
        {rolling12.recordedCount > 0 && <div className="rd-home-budget-card">
    <div className="rd-card-head"><strong>Projection from monthly budget</strong></div>
    <div className="rd-home-budget-rows">
      {rolling12.months.slice(0, monthsCount).map((m) => <div key={m.yearMonth} style={{ display: "grid" }}>
        <strong>{monthLabel(m.yearMonth)} {m.yearMonth.slice(0, 4)}</strong>
        {m.recorded ? <>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><span>Account balance at month end (includes savings)</span><b>{money(m.endBalanceOre)}</b></div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><span>Savings set aside this month</span><b>{m.source === "budget" ? money(m.plannedSavingsOre) : "Not recorded in forecast plan"}</b></div>
          <small className="rd-muted-sm">{m.source === "budget" ? "From monthly budget" : "From forecast plan; no monthly budget for this month"}</small>
        </> : <small>No monthly budget or forecast plan recorded.</small>}
      </div>)}
      <div><span>Safe to spend per day (everyday budget only, excludes savings)</span><b>{fcBudget.hasBudget ? whole(fcBudget.safePerDayOre) + "/day" : "—"}</b></div>
    </div>
    <small className="rd-muted-sm">Same budget projection as Home and the 12-month view. The day-by-day chart shows scheduled payments.</small>
  </div>}<Note extras={extras} page="forecast" month={today.slice(0, 7)} onManage={() => onManage("planning")} />
      </aside>
    </div>
  );
}
function Debts({snapshot,today,extras,judgements,onManage,repository,busy,run}:ViewProps){
 const data=buildDebtLedger(snapshot,judgements,today);
 const upcoming=debtUpcomingPayments(data,snapshot,today,judgements,extras);
 const {totals}=data;
 const groups=debtGroups(data.items),paid=paidEntries(data.settled);
 const [showPaid,setShowPaid]=useState(false);
 const [picked,setPicked]=useState<Set<string>>(new Set());
 const [editing,setEditing]=useState<Debt|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(editing&&!dialog.current?.open)dialog.current?.showModal();},[editing]);
 const expanded=useExpanded();
 const owed=totals.owedOre-totals.familyOre;
 const cash=planningBalance(snapshot,today)?.amount_ore??null;
 // Preserve the v2.10 planner's eligible, dated current-month payments.
 const payable=data.items.filter(i=>i.status==="active"||i.status==="in_plan"||i.status==="with_collector").flatMap(i=>{
   if(judgements.commitments[i.id]?.payoffEligible===false)return [];
   const d=snapshot.debts.find(d=>"debt:"+d.id===i.id);
   if(d)return debtSchedule(d,monthEnd(today),today,snapshot.debtPayments??[]).map(p=>({id:i.id+":"+p.dueDate,name:debtName(i.label),date:p.dueDate,amountOre:p.amountOre}));
   return i.nextPayment.date&&i.nextPayment.date<=monthEnd(today)&&i.nextPayment.amountOre?[{id:i.id,name:debtName(i.label),date:i.nextPayment.date,amountOre:i.nextPayment.amountOre}]:[];
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const selected=payoffSelection(cash,payable,picked);
 const next=upcoming.payments[0];
 const dueDetail=[upcoming.payday?"by "+dateLabel(upcoming.payday):"through "+dateLabel(monthEnd(today)),upcoming.awaitingOre>0?"incl. "+kr(upcoming.awaitingOre)+" waiting for a letter":null,upcoming.pendingDateOre>0?kr(upcoming.pendingDateOre)+" waiting, date not set":null,upcoming.unknownDue?"Some amounts not known yet":null].filter(Boolean).join(" · ");
 function debtRow(item:DebtLedgerItem){
   const open=expanded.opened.has(item.id),chip=statusChip(item.status),progress=paymentProgress(item),interest=interestText(item.interestRateBps),parts=breakdown(item);
   const name=debtName(item.label),creditor=debtName(item.creditor);
   return <div key={item.id} id={"rd-row-"+item.id} className={"rd-item"+(open?" rd-open":"")}>
    <button className="rd-row" aria-expanded={open} onClick={()=>expanded.toggle(item.id)}>
      <span className={item.nextPayment.overdue?"rd-negative":""}>{rowTiming(item,dateLabel)}{item.nextPayment.overdue&&item.nextPayment.date&&<small>{dateLabel(item.nextPayment.date)}</small>}</span>
      <span className={"rd-dot"+(item.nextPayment.overdue?" late":"")}><i/></span>
      <span className="rd-what">{name} {chip&&<span className="rd-label rd-status-chip">{chip}</span>}{creditor!==name&&<small>{creditor}</small>}{interest&&<small>{interest}</small>}</span>
      <strong>{item.status==="settled"?kr(item.paidOre):balanceText(item.remainingOre)}</strong><span className="rd-chevron" aria-hidden="true">⌄</span>
      {progress&&<span className="rd-payment-progress"><small>{progress.text}</small><progress max={1} value={progress.value} aria-label={progress.text}/></span>}
    </button>
    {open&&<div className="rd-detail">
      {parts&&<p>{parts}</p>}
      {item.status!=="settled"&&<p>{nextText(item,dateLabel)}</p>}
      {item.debtItems.length>0&&<h3>Original invoices</h3>}
      {item.debtItems.map(i=><div key={i.id}><b>{debtName(i.label)}</b><span>{kr(i.amount_ore)}</span><small>{[itemType(i.kind),i.invoice_ref,i.due_date?dateLabel(i.due_date):null].filter(Boolean).join(" · ")}</small></div>)}
      {item.history.length>0&&<h3>Payments</h3>}
      {item.history.map(p=><div key={p.id}><b>{p.date?dateLabel(p.date):"No date yet"}</b><span>{kr(p.amountOre)}</span><small>{paymentType(p.kind)}{p.linkedToBank?" · From your bank":""}</small></div>)}
      {item.caseRef&&<p>Case {item.caseRef}</p>}
      {item.notes&&<details><summary>More</summary><p className="rd-payment-notes">{item.notes}</p></details>}
      {item.source==="debt"&&<button className="rd-outline" disabled={busy} onClick={()=>{const row=snapshot.debts.find(d=>"debt:"+d.id===item.id);if(row)setEditing(row);}}>Edit</button>}
    </div>}
   </div>;
 }
 return <div className="rd-main rd-debts"><section>
   <Hero kicker="Debts">You have {whole(owed)} to pay{totals.familyOre>0?", plus "+whole(totals.familyOre)+" to family":""}.</Hero>
   <div className="rd-strip rd-three">
     <Stat label="You owe" value={whole(owed)} detail={totals.familyOre>0?"plus "+whole(totals.familyOre)+" to family":"Outside family loans"}/>
     <Stat label={upcoming.payday?"Bills and debts due":"Due in this period"} value={whole(upcoming.dueOre)} detail={dueDetail}/>
     {totals.settledPaidOre===0&&next?<Stat label="Next payment" value={next.amountOre===null?paymentAmount(null):whole(next.amountOre)} detail={upcomingText(next,dateLabel)}/>:<Stat label="Paid so far" value={whole(totals.settledPaidOre)} detail={data.settled.length+" paid debts"}/>}
   </div>
   {upcoming.payments.length>0&&<><h2 className="rd-extra-heading">Next up</h2><div className="rd-next-up">{upcoming.payments.slice(0,3).map(p=><button key={p.id} onClick={()=>expanded.select(p.debtId)}><b>{debtName(p.name)}</b><span className={p.overdue?"rd-negative":""}>{upcomingText(p,dateLabel)}{p.overdue?" · Overdue":""}</span><strong>{paymentAmount(p.amountOre)}</strong></button>)}</div></>}
   {groups.map(g=><div key={g.name}><div className="rd-listhead"><h2>{g.name}</h2><span className="rd-head-spacer"/><b>{kr(g.subtotal)}{g.unknown?" + unknown":""}</b></div><div className="rd-timeline">{g.rows.map(debtRow)}</div></div>)}
   {!data.items.length&&<p className="rd-foot">No outstanding debts.</p>}
   <div className="rd-extra-heading"><button className="rd-paid-row" aria-expanded={showPaid} onClick={()=>setShowPaid(!showPaid)}><b>Paid · {data.settled.length} · {kr(totals.settledPaidOre)} paid</b><span aria-hidden="true">{showPaid?"⌃":"⌄"}</span></button>
   {showPaid&&<div className="rd-timeline">{paid.named.map(debtRow)}{paid.earlierCount>0&&<p className="rd-earlier">Earlier payments · {paid.earlierCount} · {kr(paid.earlierPaid)}</p>}</div>}</div>
 </section><aside className="rd-side"><h2>Payoff planner</h2><p className="rd-sidelead">Pick what to pay with the <b>{cash===null?"balance not known yet":kr(cash)}</b> you have now.</p>
 {payable.map(p=><label key={p.id} className="rd-planner-row"><input type="checkbox" checked={picked.has(p.id)} onChange={()=>setPicked(prev=>{const next=new Set(prev);if(next.has(p.id))next.delete(p.id);else next.add(p.id);return next;})}/><span>{p.name}<small>{p.date<today?"Overdue":dateLabel(p.date)}</small></span><b>{kr(p.amountOre)}</b></label>)}
 <div className="rd-plan-result"><div className={"rd-big"+(selected.leftOre!==null&&selected.leftOre<0?" rd-negative":"")}>{balanceText(selected.leftOre)}</div><p>{selected.selectedOre?kr(selected.selectedOre)+" selected"+(selected.leftOre!==null&&selected.leftOre<0?" · more than you have":""):"Pick payments to see what is left"}</p><progress max={Math.max(1,cash??0)} value={Math.min(Math.max(1,cash??0),selected.selectedOre)} aria-label="Cash selected"/></div>
 <Note extras={extras} page="debts" month={today.slice(0,7)} onManage={()=>onManage("planning")}/></aside>
 {editing&&<dialog ref={dialog} className="rd-edit-sheet" onCancel={()=>setEditing(null)} aria-label="Edit debt"><Editor key={editing.id} section="debts" row={editing} snapshot={snapshot} today={today} busy={busy} onClose={()=>setEditing(null)} onSave={write=>run(async()=>{await repository.saveCatalog(write,editing);})}/></dialog>}
 </div>;
}
export default function RedesignPages(props:Props){
 const judgements=useMemo(()=>workspaceJudgements(props.extras,props.today.slice(0,7)),[props.extras,props.today]);
 const viewProps={...props,judgements};
 return <div className="rd-view">{props.page==="home"?<Home {...viewProps}/>:props.page==="spending"?<Spending {...viewProps}/>:props.page==="forecast"?<Forecast {...viewProps}/>:props.page==="savings"?<SavingsPage {...props}/>:props.page==="budget"?<BudgetingPage {...props}/>:<Debts {...viewProps}/>}</div>;
}
