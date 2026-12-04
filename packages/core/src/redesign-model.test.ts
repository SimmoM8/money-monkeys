import { describe,expect,it } from "vitest";
import { workspaceJudgements,workspaceNote,workspaceCommitments,workspaceForecast,workspaceSpending,runningBalance,payoffSelection,EMPTY_WORKSPACE_EXTRAS,type WorkspaceExtras,type WorkspaceEvent } from "./redesign-model";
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
   const rules=workspaceJudgements(plan({commitments:{"obligation:invoice":{status:"duplicate",duplicateOf:"debt:collector",rationale:"Same synthetic claim"},"debt:family":{status:"family",rationale:"Separate loan"}}}));
   const data=workspaceCommitments(snapshot,today,"2026-02-28",rules);
   expect(data.totalOre).toBe(5200);
   expect(data.family.map(d=>d.remainingOre)).toEqual([2000]);
   expect(data.excluded.map(d=>d.id)).toEqual(["obligation:invoice"]);
   expect(data.items.map(i=>i.id)).toEqual(["bill","collector"]);
   const invalid=workspaceJudgements(plan({commitments:{"obligation:invoice":{status:"duplicate",duplicateOf:"debt:missing",rationale:"Missing target"}}}));
   const fallback=workspaceCommitments(snapshot,today,"2026-02-28",invalid);
   expect(fallback.firm.some(d=>d.id==="obligation:invoice")).toBe(true);
   expect(fallback.warnings.some(w=>w.includes("no active firm target"))).toBe(true);
 });
 it("keeps a certain scheduled line and optional outflow range distinct from a possible income catch-up",()=>{
   const snapshot={...empty,bills:[bill],income:[wage],balance:cash,assumptions:[assumption("rent"),assumption("csn",{name:"CSN synthetic",direction:"inflow",min_amount_ore:0,max_amount_ore:8000,confidence:"uncertain"}),assumption("estimate",{min_amount_ore:200,max_amount_ore:400})]};
   const rules=workspaceJudgements(plan({assumptions:{rent:{scenario:"rent",rationale:"Synthetic optional timing"}}}));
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
   const snapshot={...empty,transactions:[tx("purchase",900),tx("loan",1200,{economic_judgement:true,economic_exclusion_kind:"loan_principal",economic_excluded_ore:1000}),tx("out",10000,{accounting_role:"transfer"}),tx("in",10000,{direction:"income",accounting_role:"transfer"}),tx("settlement",500,{accounting_role:"settlement"}),tx("income",3000,{direction:"income",category:"salary"}),tx("mirror",500,{bank_account_id:"credit",economic_exclusion_kind:"klarna_invoice_mirror",economic_excluded_ore:500,economic_judgement:true}),tx("legacy-transfer",100,{category:"transfers"}),tx("legacy-credit",150,{category:"transfers",direction:"income"})],planning:{...evidence,accounts:[{id:"credit",connection_id:"bank",active:true,include_balance:false,currency:"SEK",last_balance_ore:null,balance_at:null}]},obligationLines:[{id:"line",obligation_id:"invoice",merchant:"Synthetic purchase",amount_ore:500,spend_date:today}]};
   const data=workspaceSpending(snapshot,"2026-02",workspaceJudgements(EMPTY_WORKSPACE_EXTRAS));
   expect(data).toMatchObject({trueSpendOre:1600,outOre:2600,inOre:3000,transfersOre:10100,transferCount:4,settlementsOre:500});
   expect(data.groups.find(g=>g.name==="Debt repayments")?.amountOre).toBe(1700);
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
   const extras:WorkspaceExtras={...EMPTY_WORKSPACE_EXTRAS,plans:[{id:"old",period:"workspace",version:1,updated_at:"2026-02-01",author:"grok",payload:{groups:{other:"Subscriptions"}}},{id:"new",period:"workspace",version:2,updated_at:today,author:"grok",payload:{groups:{other:"Everyday"}}},{id:"note",period:"workspace:spending:2026-02",author:"grok",updated_at:at,body:"Synthetic note"}]};
   expect(workspaceJudgements(extras).groups.other).toBe("Everyday");
   expect(workspaceNote(extras,"spending","2026-02")?.body).toBe("Synthetic note");
   expect(workspaceNote(extras,"forecast")).toBeNull();
 });
});

describe("legacy accountant records",()=>{
 it("uses explicit legacy debt note references, not equal amounts, and keeps immediate rent optional",()=>{
   const snapshot={...empty,bills:[{...bill,title:"December rent – part 1 (agreed now)"}],debts:[{...debt,notes:"Same underlying debt as open Klarna obligation abcdef12. Synthetic evidence."}],planning:{...evidence,obligations:[{...evidence.obligations[0]!,id:"abcdef12-0000-4000-8000-000000000001"}],settlements:[]},income:[wage],balance:cash};
   const rules=workspaceJudgements(EMPTY_WORKSPACE_EXTRAS);
   const base=workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,opts);
   expect(base.commitments.excluded[0]?.id).toBe("obligation:abcdef12-0000-4000-8000-000000000001");
   expect(base.scenarios.rent.maxOre).toBe(1200);
   expect(base.points.some(p=>p.source==="bill")).toBe(false);
   expect(workspaceForecast(snapshot,today,"2026-02-28",rules,EMPTY_WORKSPACE_EXTRAS,{...opts,rent:true}).points.some(p=>p.source==="bill")).toBe(true);
 });
 it("reads off-catalog debts from the monthly plan with explicit currency units",()=>{
   const extras:WorkspaceExtras={...EMPTY_WORKSPACE_EXTRAS,plans:[{period:"2026-02",author:"grok",body:"Synthetic monthly note",payload:{offCatalogDebts:[{name:"Synthetic enforcement",amountOre:8100,status:"firm"},{name:"Synthetic relative",amountSek:250,status:"family"},{name:"Synthetic unknown",status:"unknown"}]}}]};
   const result=workspaceCommitments(empty,today,"2026-02-28",workspaceJudgements(extras,"2026-02"));
   expect(result.totalOre).toBe(8100);
   expect(result.family[0]?.remainingOre).toBe(25000);
   expect(result.offCatalog.find(d=>d.name==="Synthetic unknown")?.remainingOre).toBeNull();
   expect(workspaceNote(extras,"forecast")?.body).toBe("Synthetic monthly note");
 });
});
