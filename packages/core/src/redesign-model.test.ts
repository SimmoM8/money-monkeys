import { describe,expect,it } from "vitest";
import { workspaceJudgements,workspaceNote,workspaceCommitments,workspaceForecast,workspaceSpending,runningBalance,payoffSelection,EMPTY_WORKSPACE_EXTRAS,type WorkspaceExtras,type WorkspaceEvent } from "./redesign-model";
import { applyForecastWhatIfs, buildForecastWhatIfs, everydayDailyPace, groupInScope } from "./redesign-model";
import type { FinanceSnapshot } from "./finance-repository";
import type { Bill,Debt,Transaction,IncomeSource } from "./database";
import type { ForecastAssumption } from "./assumptions";
import type { PlanningEvidence } from "./planning";
const today="2026-02-10",at=today+"T09:00:00Z";
const owned={id:"synthetic",user_id:"synthetic-owner",created_at:at,updated_at:at};
const empty:FinanceSnapshot={bills:[],transactions:[],subscriptions:[],debts:[],categories:[],income:[],balance:null,obligationLines:[]};
const bill:Bill={...owned,id:"bill",title:"Synthetic bill",amount_ore:1200,due_date:"2026-02-12",recurrence:"none",status:"pending",category:"rent",notes:null};
const debt:Debt={...owned,id:"collector",creditor:"Synthetic collector",original_amount_ore:6000,remaining_balance_ore:4000,instalment_amount_ore:1000,due_day:18,notes:"Synthetic plan"};
const wage:IncomeSource={...owned,id:"income",name:"Synthetic wages",amount_ore:2500,pay_day:20,expected_date:"2026-02-20",frequency:"once",category:"salary",active:true};
const cash={user_id:owned.user_id,amount_ore:2000,as_of:at};
const tx=(id:string,amount:number,extra:Partial<Transaction>={}):Transaction=>({...owned,id,description:"Synthetic transaction",amount_ore:amount,direction:"expense",transaction_date:today,category:"groceries",notes:null,bill_id:null,occurrence_date:null,...extra});
const assumption=(id:string,extra:Partial<ForecastAssumption>={}):ForecastAssumption=>({...owned,id,assumption_id:id,revision:1,name:"Synthetic estimate",direction:"outflow",expected_date:"2026-02-15",min_amount_ore:300,max_amount_ore:500,confidence:"likely",rationale:"Synthetic evidence",evidence_ref:"Synthetic reference",source_document_id:null,invoice_period_end:null,review_date:"2026-02-25",expires_on:"2026-02-28",status:"active",created_by:"grok",...extra});
const plan=(payload:Record<string,unknown>):WorkspaceExtras=>({...EMPTY_WORKSPACE_EXTRAS,plans:[{id:"plan",period:"workspace",author:"grok",updated_at:at,version:1,payload}]});
const evidence:PlanningEvidence={documents:[],obligations:[{id:"invoice",kind:"klarna_monthly_invoice",status:"partial",period_start:"2026-01-15",period_end:"2026-02-14",charge_date:"2026-02-19",total_ore:5000}],settlements:[{obligation_id:"invoice",transaction_id:"paid",amount_ore:1000}],accounts:[],connections:[]};
const opts={rent:false,csn:false,small:false};

describe("four-page workspace",()=>{
 it("shows owner-recorded family and duplicate relationships only with an active target",()=>{
   const snapshot={...empty,debts:[debt,{...debt,id:"family",remaining_balance_ore:2000}],bills:[bill],planning:evidence};
   const rules=workspaceJudgements(plan({commitments:{"bill:bill":{status:"firm",rationale:"Verified bill"},"debt:collector":{status:"firm",rationale:"Verified debt"},"obligation:invoice":{status:"duplicate",duplicateOf:"debt:collector",rationale:"Same synthetic claim"},"debt:family":{status:"family",rationale:"Separate loan"}}}));
   const data=workspaceCommitments(snapshot,today,"2026-02-28",rules);
   expect(data.totalOre).toBe(5200);
   expect(data.family.map(d=>d.remainingOre)).toEqual([2000]);
   expect(data.excluded.map(d=>d.id)).toEqual(["obligation:invoice"]);
   expect(data.items.map(i=>i.id)).toEqual(["bill","collector"]);
   const invalid=workspaceJudgements(plan({commitments:{"obligation:invoice":{status:"duplicate",duplicateOf:"debt:missing",rationale:"Missing target"}}}));
   const fallback=workspaceCommitments(snapshot,today,"2026-02-28",invalid);
   expect(fallback.excluded.find(d=>d.id==="obligation:invoice")?.status).toBe("unreviewed");
   expect(fallback.items.some(d=>d.id==="invoice")).toBe(true);
   expect(fallback.warnings.some(w=>w.includes("no active explicitly firm target"))).toBe(true);
 });
 it("keeps a certain scheduled line and optional outflow range distinct from a possible income catch-up",()=>{
   const snapshot={...empty,bills:[bill],income:[wage],balance:cash,assumptions:[assumption("rent"),assumption("csn",{name:"CSN synthetic",direction:"inflow",min_amount_ore:0,max_amount_ore:8000,confidence:"uncertain"}),assumption("estimate",{min_amount_ore:200,max_amount_ore:400})]};
   const rules=workspaceJudgements(plan({assumptions:{rent:{scenario:"rent",rationale:"Synthetic optional timing"},csn:{scenario:"csn",rationale:"Synthetic possible inflow"}}}));
   const base=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(base).toMatchObject({cashOre:2000,dueMinOre:1700,dueMaxOre:2100,payday:"2026-02-20",paydayOre:2500,lowestBeforePaydayOre:800,endOre:3300,scenarios:{rent:{minOre:300,maxOre:500},csn:{minOre:0,maxOre:8000}}});
   const scenario=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,{rent:true,csn:true,small:false});
   expect(scenario.endOre).toBe(2800);
   expect(scenario.points.map(p=>p.amountOre)).toEqual([-1200,-500,2500]);
   expect(scenario.scenarios.csn.maxOre).toBe(8000);
   expect(workspaceForecast({...snapshot,balance:null},today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts).endOre).toBeNull();
 });
 it("does not reserve unverified dates or count withdrawn assumptions",()=>{
   const rules=workspaceJudgements(plan({commitments:{"debt:collector":{status:"firm",noDueDate:true,rationale:"No plan recorded"}}}));
   const snapshot={...empty,debts:[debt],balance:cash,assumptions:[assumption("x"),assumption("x",{revision:2,status:"withdrawn"})]};
   const forecast=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(forecast.commitments.firm[0]).toMatchObject({remainingOre:4000,date:null,dueOre:0});
   expect(forecast.points).toEqual([]);
   expect(forecast.dueMaxOre).toBe(0);
 });
 it("separates economic spending from cash repayments and never adds transfer legs or obligation lines to cash",()=>{
   const snapshot={...empty,transactions:[tx("purchase",900,{accounting_role:"spend"}),tx("loan",1200,{economic_judgement:true,economic_exclusion_kind:"loan_principal",economic_excluded_ore:1000}),tx("out",10000,{accounting_role:"transfer"}),tx("in",10000,{direction:"income",accounting_role:"transfer"}),tx("settlement",500,{accounting_role:"settlement",category:"invoice-payment"}),tx("income",3000,{direction:"income",category:"salary",accounting_role:"income"}),tx("mirror",500,{bank_account_id:"credit",economic_exclusion_kind:"klarna_invoice_mirror",economic_excluded_ore:500,economic_judgement:true}),tx("legacy-transfer",100,{category:"transfers"}),tx("legacy-credit",150,{category:"transfers",direction:"income"})],planning:{...evidence,accounts:[{id:"credit",connection_id:"bank",active:true,include_balance:false,currency:"SEK",last_balance_ore:null,balance_at:null}]},obligationLines:[{id:"line",obligation_id:"invoice",merchant:"Synthetic purchase",amount_ore:500,spend_date:today}]};
   const data=workspaceSpending(snapshot,"2026-02",workspaceJudgements(plan({groups:{groceries:{group:"Everyday",rationale:"Reviewed household purchases"},"invoice-payment":{group:"Debt repayments",rationale:"Reviewed repayment"}}})));
   expect(data).toMatchObject({trueSpendOre:1600,outOre:2600,inOre:3000,transfersOre:10000,transferCount:2,settlementsOre:500,unresolvedCount:2,unresolvedIncomeOre:150,unresolvedExpenseOre:100});
   expect(data.groups.find(g=>g.name==="Debt repayments")?.amountOre).toBe(1500);
   expect(data.rows.find(r=>r.id==="settlement")?.group).toBe("Debt repayments");
   expect(data.rows.map(r=>r.id)).not.toContain("mirror");
 });
 it("computes signed running balances in conservative same-day order and payoff selections without mutating records",()=>{
   const event:WorkspaceEvent={id:"a",date:today,name:"Synthetic",detail:"",tag:"bill",source:"bill",amountOre:-2000,minOre:2000,maxOre:2000};
   const points=runningBalance(1000,[{...event,id:"b",source:"income",amountOre:4000},event]);
   expect(points.map(p=>p.afterOre)).toEqual([-1000,3000]);
   expect(payoffSelection(1000,[{id:"a",amountOre:2000},{id:"b",amountOre:500}],new Set(["a"]))).toEqual({selectedOre:2000,leftOre:-1000});
   expect(payoffSelection(null,[{id:"a",amountOre:2000}],new Set(["a"])).leftOre).toBeNull();
 });
 it("uses the latest stored accountant plan and page-specific notes",()=>{
   const extras:WorkspaceExtras={...EMPTY_WORKSPACE_EXTRAS,plans:[{id:"old",period:"workspace",version:1,updated_at:"2026-02-01",author:"grok",payload:{groups:{other:{group:"Subscriptions",rationale:"Original explicit group"}}}},{id:"new",period:"workspace",version:2,updated_at:today,author:"grok",payload:{groups:{other:{group:"Everyday",rationale:"Revised explicit group"}}}},{id:"note",period:"workspace:spending:2026-02",author:"grok",updated_at:at,body:"Synthetic note"}]};
   expect(workspaceJudgements(extras).groups.other?.group).toBe("Everyday");
   expect(workspaceNote(extras,"spending","2026-02")?.body).toBe("Synthetic note");
   expect(workspaceNote(extras,"forecast")).toBeNull();
 });
});

describe("legacy accountant records",()=>{
 it("never infers duplicate claims or optional payments from titles and notes",()=>{
   const snapshot={...empty,bills:[{...bill,title:"December rent – part 1 (agreed now)"}],debts:[{...debt,notes:"Same underlying debt as open Klarna obligation abcdef12. Synthetic evidence."}],planning:{...evidence,obligations:[{...evidence.obligations[0]!,id:"abcdef12-0000-4000-8000-000000000001"}],settlements:[]},income:[wage],balance:cash};
   const rules=workspaceJudgements(EMPTY_WORKSPACE_EXTRAS);
   const base=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(base.commitments.excluded.find(d=>d.id==="obligation:abcdef12-0000-4000-8000-000000000001")?.status).toBe("unreviewed");
   expect(base.scenarios.rent.count).toBe(0);
   expect(base.points.some(p=>p.source==="bill")).toBe(true);
   expect(base.points.some(p=>p.source==="obligation")).toBe(true);
   const explicit=workspaceJudgements(plan({commitments:{"bill:bill":{status:"firm",scenario:"rent",noDueDate:true,rationale:"Owner designated immediate scenario"},"debt:collector":{status:"firm",rationale:"Reviewed surviving balance"},"obligation:abcdef12-0000-4000-8000-000000000001":{status:"duplicate",duplicateOf:"debt:collector",rationale:"Reviewed identical claim"}}}));
   const reviewed=workspaceForecast(snapshot,today,"2026-02-28",explicit,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(reviewed.scenarios.rent.maxOre).toBe(1200);
   expect(reviewed.points.some(p=>p.source==="bill"||p.source==="obligation")).toBe(false);
   expect(workspaceForecast(snapshot,today,"2026-02-28",explicit,EMPTY_WORKSPACE_EXTRAS,{...opts,rent:true}).points.find(p=>p.source==="bill")?.date).toBe(today);
 });
 it("reads off-catalog debts from the monthly plan using the exact structured schema",()=>{
   const extras:WorkspaceExtras={...EMPTY_WORKSPACE_EXTRAS,plans:[{period:"2026-02",author:"grok",body:"Synthetic monthly note",payload:{offCatalogDebts:[{id:"enforcement",name:"Synthetic enforcement",remainingOre:8100,status:"firm",rationale:"Verified balance"},{id:"relative",name:"Synthetic relative",remainingOre:25000,status:"family",rationale:"Verified loan"},{id:"unknown",name:"Synthetic unknown",status:"unknown",rationale:"No evidence"}]}}]};
   const result=workspaceCommitments(empty,today,"2026-02-28",workspaceJudgements(extras,"2026-02"));
   expect(result.totalOre).toBe(8100);
   expect(result.family[0]?.remainingOre).toBe(25000);
   expect(result.offCatalog.find(d=>d.name==="Synthetic unknown")?.remainingOre).toBeNull();
   expect(workspaceNote(extras,"forecast")?.body).toBe("Synthetic monthly note");
 });
});

describe("explicit decisions only",()=>{
 it("does not map categories or transfers by names; cash scope is a stored decision",()=>{
   const snapshot={...empty,transactions:[
     tx("named-transfer",100,{category:"transfers",description:"Own account transfer"}),
     tx("named-debt",200,{category:"debt",accounting_role:"spend",description:"Debt collector"}),
     tx("scope",300,{accounting_role:"spend",bank_account_id:"cash",category:"rent"}),
     tx("confirmed-transfer",400,{accounting_role:"transfer"}),
     tx("explicit-mirror",500,{economic_judgement:true,economic_exclusion_kind:"klarna_invoice_mirror",economic_excluded_ore:500})
   ]};
   const noRules=workspaceSpending(snapshot,"2026-02",workspaceJudgements(EMPTY_WORKSPACE_EXTRAS));
   expect(noRules.outOre).toBe(200);
   expect(noRules.transfersOre).toBe(400);
   expect(noRules.groups.find(g=>g.name==="Debt repayments")?.amountOre).toBe(0);
   expect(noRules.groups.find(g=>g.name==="Needs review")?.amountOre).toBe(200);
   expect(noRules.unresolvedCount).toBe(3);
   const rules=workspaceJudgements(plan({groups:{debt:{group:"Everyday",rationale:"Reviewed expense"},rent:{group:"Housing & bills",rationale:"Reviewed rent"}},cashAccounts:{cash:{include:true,rationale:"Reviewed cash account"}}}));
   const reviewed=workspaceSpending(snapshot,"2026-02",rules);
   expect(reviewed.outOre).toBe(500);
   expect(reviewed.unresolvedCount).toBe(1);
 });
 it("does not infer scenario or off-catalog status from keywords or a range",()=>{
   const extra=plan({offCatalogDebts:[{id:"loan",name:"Family loan",notes:"family, firm debt",remainingOre:5000}],groups:{rent:"Housing & bills"}});
   const rules=workspaceJudgements(extra);
   expect(rules.offCatalog[0]?.status).toBe("unreviewed");
   expect(workspaceJudgements(plan({offCatalogDebts:[{id:"legacy",name:"Legacy",amountSek:5000,status:"firm",rationale:"Not a remainingOre field"}]})).offCatalog[0]?.remainingOre).toBeNull();
   expect(workspaceJudgements(plan({offCatalogDebts:[{id:"same",name:"A",remainingOre:100,status:"firm",rationale:"Evidence"},{id:"same",name:"B",remainingOre:200,status:"firm",rationale:"Evidence"}]})).offCatalog.every(d=>d.status==="unreviewed")).toBe(true);
   expect(rules.groups.rent).toBeUndefined();
   const snapshot={...empty,balance:cash,assumptions:[assumption("csn",{name:"CSN synthetic",direction:"inflow",confidence:"uncertain",min_amount_ore:0,max_amount_ore:8000}),assumption("small",{name:"Small bills",confidence:"certain",min_amount_ore:300,max_amount_ore:500})]};
   const result=workspaceForecast(snapshot,today,"2026-02-28",rules,extra,opts);
   expect(result.scenarios.csn.count).toBe(0);
   expect(result.scenarios.small.count).toBe(0);
   expect(result.points).toEqual([]);
   expect(result.dueMaxOre).toBe(500);
   expect(result.warnings.some(w=>w.includes("explicit scenario placement"))).toBe(true);
 });
 it("puts a recorded income floor on the baseline and keeps only the upside optional",()=>{
   const snapshot={...empty,balance:cash,assumptions:[assumption("csn",{name:"CSN synthetic",direction:"inflow",confidence:"likely",min_amount_ore:41140,max_amount_ore:45700,expected_date:"2026-02-20"})]};
   const rules=workspaceJudgements(plan({assumptions:{csn:{scenario:"csn",rationale:"Recorded CSN range"}}}));
   const result=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(result.paydayOre).toBe(41140);
   expect(result.incomeUpsideOre).toBe(4560);
   expect(result.points.some(p=>p.amountOre===41140)).toBe(true);
 });
 it("clears the overlap warning once every record has an explicit decision",()=>{
   const snapshot={...empty,debts:[debt],bills:[bill],planning:evidence};
   const undecided=workspaceCommitments(snapshot,today,"2026-02-28",workspaceJudgements(EMPTY_WORKSPACE_EXTRAS));
   expect(undecided.warnings.some(w=>w.includes("still need an explicit decision"))).toBe(true);
   const decided=workspaceCommitments(snapshot,today,"2026-02-28",workspaceJudgements(plan({commitments:{"bill:bill":{status:"firm",rationale:"Verified bill"},"debt:collector":{status:"firm",rationale:"Verified debt"},"obligation:invoice":{status:"firm",rationale:"Verified invoice"}}})));
   expect(decided.warnings.some(w=>w.includes("may overlap")||w.includes("still need an explicit decision"))).toBe(false);
 });
});

describe("v2.12 spending & dynamic forecast what-ifs", () => {
  it("merges debt category and debt-repayments into one Debt repayments row without breaking other categories", () => {
    const t1 = { ...owned, id: "t-debt-1", description: "Coeo", counterparty: "Coeo", amount_ore: 154000, direction: "expense" as const, category: "debt", transaction_date: "2026-02-10", bill_id: null, occurrence_date: null, notes: null, bank_account_id: null, external_id: null, booking_status: "BOOK" as const, raw_description: null, category_source: null, needs_review: false, metadata: null, accounting_role: "debt_repayment" as const, accounting_role_source: "user" as const, reconciliation_pending: false, reconciliation_link_id: null, liability_account_id: null };
    const t2 = { ...t1, id: "t-debt-2", description: "Klarna plan", counterparty: "Klarna", amount_ore: 6867, accounting_role: "settlement" as const };
    const t3 = { ...t1, id: "t-fee", description: "Late fee", counterparty: "Collector", amount_ore: 18000, category: "collection-fees", accounting_role: "spend" as const };
    const snap = {
      ...empty,
      categories: [
        { ...owned, id: "c1", key: "debt", name: "Debt payments", kind: "expense" as const, metadata: null },
        { ...owned, id: "c2", key: "collection-fees", name: "Collection & late fees", kind: "expense" as const, metadata: null },
      ],
      transactions: [t1, t2, t3],
    };
    const rules = workspaceJudgements(plan({
      groups: {
        debt: { group: "Debt repayments", rationale: "Creditor payments" },
        "collection-fees": { group: "Debt repayments", rationale: "Collector fees" },
      },
    }));
    const spending = workspaceSpending(snap, "2026-02", rules);
    expect(spending.cats.map((c) => ({ key: c.key, label: c.label, amountOre: c.amountOre, count: c.count }))).toEqual([
      { key: "debt-repayments", label: "Debt repayments", amountOre: 160867, count: 2 },
      { key: "collection-fees", label: "Collection & late fees", amountOre: 18000, count: 1 },
    ]);
  });

  it("computes honest everyday daily pace and scope filtering deterministically", () => {
    expect(groupInScope("Housing & bills", "fixed")).toBe(true);
    expect(groupInScope("Subscriptions", "fixed")).toBe(true);
    expect(groupInScope("Debt repayments", "fixed")).toBe(true);
    expect(groupInScope("Everyday", "fixed")).toBe(false);
    expect(groupInScope("Everyday", "everyday")).toBe(true);
    expect(groupInScope("Needs review", "fixed")).toBe(false);
    expect(groupInScope("Needs review", "everyday")).toBe(false);
    const makeSpending = (everydayOre: number) => ({
      ...workspaceSpending(empty, "2026-02", workspaceJudgements(EMPTY_WORKSPACE_EXTRAS)),
      groups: [
        { name: "Debt repayments" as const, amountOre: 0 },
        { name: "Housing & bills" as const, amountOre: 500000 },
        { name: "Subscriptions" as const, amountOre: 50000 },
        { name: "Everyday" as const, amountOre: everydayOre },
        { name: "Needs review" as const, amountOre: 0 },
      ],
    });
    const pace = everydayDailyPace(makeSpending(273000), makeSpending(744000), 10, 30);
    expect(pace).toEqual({ everydayOre: 273000, prevEverydayOre: 744000, dailyOre: 27300, prevDailyOre: 24800, changePct: 10 });
  });

  it("builds live what-if scenarios only from real records and recalculates forecast deterministically", () => {
    const sub = { ...owned, id: "s1", name: "Streaming", amount_ore: 15000, billing_cycle: "monthly" as const, next_renewal: "2026-02-12", category: "subscriptions", status: "active" as const, metadata: null };
    const inflow = assumption("a-csn", { name: "CSN back pay", direction: "inflow", expected_date: "2026-02-15", min_amount_ore: 1000000, max_amount_ore: 1000000, confidence: "certain" });
    const outflow = assumption("a-mum", { name: "Mum loan repayment", direction: "outflow", expected_date: "2026-02-16", min_amount_ore: 500000, max_amount_ore: 500000, confidence: "certain" });
    const snap = {
      ...empty,
      balance: { ...owned, id: "bal", amount_ore: 200000, as_of: today, notes: null, balance_source: "bank" as const, bank_balance_at: at, bank_balance_stale: false },
      subscriptions: [sub],
      assumptions: [inflow, outflow],
    };
    const rules = workspaceJudgements(EMPTY_WORKSPACE_EXTRAS);
    const base = workspaceForecast(snap, today, "2026-02-28", rules, EMPTY_WORKSPACE_EXTRAS, opts);
    const whatIfs = buildForecastWhatIfs(base);
    expect(whatIfs.map((w) => w.id)).toEqual(["defer:assumption:a-csn", "pause:subscriptions", "defer:assumption:a-mum"]);
    const paused = applyForecastWhatIfs(base, whatIfs, new Set(["pause:subscriptions"]));
    expect(paused.endDeltaOre).toBe(15000);
    expect(paused.endOre).toBe((base.endOre ?? 0) + 15000);
    const deferred = applyForecastWhatIfs(base, whatIfs, new Set(["defer:assumption:a-mum"]));
    expect(deferred.endDeltaOre).toBe(500000);
    const delayed = applyForecastWhatIfs(base, whatIfs, new Set(["defer:assumption:a-csn"]));
    expect(delayed.endDeltaOre).toBe(-1000000);
  });
});
