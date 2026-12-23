import { describe,expect,it } from "vitest";
import { buildDebtLedger, monthsRemaining, debtNextPaymentLabel } from "./debt-ledger";
import { debtSchedule } from "./debt-schedule";
import { buildDue } from "./payday";
import { buildForecast } from "./forecast";
import { workspaceJudgements, EMPTY_WORKSPACE_EXTRAS } from "./redesign-model";
import type { FinanceSnapshot } from "./finance-repository";
import type { Debt, DebtPayment, DebtItem, Bill } from "./database";
const today="2026-02-10",at=today+"T00:00:00Z";
const owned={id:"synthetic",user_id:"owner",created_at:at,updated_at:at};
const empty:FinanceSnapshot={bills:[],transactions:[],subscriptions:[],debts:[],categories:[],income:[],balance:null,obligationLines:[]};
const debt=(extra:Partial<Debt>={}):Debt=>({...owned,id:"claim",creditor:"Example creditor",original_amount_ore:7000,remaining_balance_ore:11000,instalment_amount_ore:3000,due_day:null,kind:"collector_case",status:"in_plan",next_payment_state:"scheduled",next_payment_date:"2026-01-31",plan_frequency:"monthly",interest_rate_bps:0,notes:"PAID",...extra});
const payment:DebtPayment={...owned,debt_id:"claim",transaction_id:null,paid_on:"2025-12-30",amount_ore:2000,applied_principal_ore:null,applied_fees_ore:null,applied_interest_ore:null,kind:"instalment",note:"Example evidence",created_by:"grok"};
const bill:Bill={...owned,id:"bill",title:"Example invoice",amount_ore:4000,due_date:"2026-03-01",recurrence:"none",status:"pending",category:"other",notes:null};
const rules=workspaceJudgements({...EMPTY_WORKSPACE_EXTRAS,plans:[{period:"workspace",author:"grok",payload:{commitments:{"bill:bill":{status:"firm",rationale:"Example"},"debt:claim":{status:"firm",rationale:"Example"},"obligation:plan":{status:"firm",rationale:"Example"},"bill:duplicate":{status:"duplicate",duplicateOf:"debt:claim",rationale:"Example"}},offCatalogDebts:[{id:"relative",name:"Example family loan",status:"family",remainingOre:5000,rationale:"Example"},{id:"unknown",name:"Example unknown",status:"unknown",remainingOre:null,rationale:"Example"}]}}]});
describe("debt ledger",()=>{
 it("counts explicit sources and components, not duplicates or disputed/unknown balances",()=>{
  const snapshot:FinanceSnapshot={...empty,debts:[debt({remaining_principal_ore:8000,remaining_fees_ore:2500,remaining_interest_ore:500}),debt({id:"disputed",status:"disputed",remaining_balance_ore:600}),debt({id:"review",status:"needs_review",remaining_balance_ore:300}),debt({id:"zero",remaining_balance_ore:0}),debt({id:"settled",status:"settled"})],bills:[bill,{...bill,id:"duplicate"},{...bill,id:"recurring",recurrence:"monthly"}],debtPayments:[payment],planning:{documents:[],accounts:[],connections:[],settlements:[],obligations:[{id:"plan",kind:"klarna_payment_plan",status:"open",period_start:null,period_end:null,charge_date:"2026-02-20",total_ore:3000,instalment_amount_ore:1000}]}};
  const ledger=buildDebtLedger(snapshot,rules,today);
  expect(ledger.totals).toMatchObject({owedOre:23000,familyOre:5000,disputedOre:600,unreviewedOre:300,unknownBalanceCount:1,capitalOre:8000,feesOre:2500,interestOre:500,unsplitOre:12000});
  expect(ledger.totals.capitalOre+ledger.totals.feesOre+ledger.totals.interestOre+ledger.totals.unsplitOre).toBe(ledger.totals.owedOre);
  expect(ledger.settled).toHaveLength(2);
  expect(ledger.items.find(i=>i.id==="debt:claim")?.progress).toBeCloseTo(2000/13000);
  const item:DebtItem={...owned,debt_id:"claim",kind:"invoice",label:"Example",invoice_ref:null,amount_ore:4000,bill_id:"bill",obligation_id:null,due_date:null,note:null};
  expect(buildDebtLedger({...snapshot,debtItems:[item,{...item,id:"plan-item",bill_id:null,obligation_id:"plan"}]},rules,today).totals.owedOre).toBe(16000);
  expect(buildDebtLedger({...snapshot,debts:snapshot.debts.map(d=>d.id==="claim"?{...d,workspace_ref:"relative"}:d)},rules,today).totals.owedOre).toBe(18000);
 });
 it("does not interpret identical titles or notes",()=>{
  const list=buildDebtLedger({...empty,debts:[debt({id:"a"}),debt({id:"b",status:"disputed"})]},workspaceJudgements(EMPTY_WORKSPACE_EXTRAS),today);
  expect(list.items.map(i=>i.status)).toContain("disputed");
  expect(list.totals.owedOre).toBe(11000);
 });
 it("distinguishes awaiting notice, legacy unknown and overdue dates",()=>{
  const waiting=debt({next_payment_state:"awaiting_notice",next_payment_date:null,notice_expected_by:"2026-02-14"});
  const item=buildDebtLedger({...empty,debts:[waiting]},rules,today).items[0]!;
  expect(item.nextPayment.date).toBeNull();expect(item.flags).toEqual([]);
  expect(debtNextPaymentLabel(item,today,String)).toContain("2026-02-14");
  expect(debtSchedule(waiting,"2026-04-30",today).map(p=>[p.dueDate,p.amountOre,p.dueDateEstimated])).toEqual([["2026-02-14",3000,true]]);
  expect(buildDue({...empty,debts:[waiting]},today,30).warnings.some(w=>w.code==="unknown_debt_date")).toBe(false);
  expect(debtSchedule(debt({next_payment_state:"awaiting_notice",next_payment_date:null,notice_expected_by:null}),"2026-04-30",today)).toEqual([]);
  expect(buildDue({...empty,debts:[debt({next_payment_state:"awaiting_notice",next_payment_date:null})]},today,30).warnings.some(w=>w.code==="unknown_debt_date")).toBe(true);
  expect(buildDebtLedger({...empty,debts:[debt({next_payment_state:null,next_payment_date:null})]},rules,today).items[0]?.flags).toContain("Next payment needs review");
  expect(debtSchedule(debt(),"2026-03-31",today).map(p=>p.dueDate)).toEqual(["2026-01-31","2026-02-28","2026-03-31"]);
  expect(buildForecast({...empty,debts:[debt()]},today,2)[0]?.items.some(i=>i.date==="2026-01-31")).toBe(true);
  expect(debtSchedule(debt({next_payment_state:null,next_payment_date:null,due_day:31}),"2026-03-31",today).map(i=>i.dueDate)).toEqual(["2026-02-28","2026-03-31"]);
 });
 it("keeps overdue payments outside the forward-looking thirty-day metric",()=>{
  const snapshot={...empty,debts:[debt(),debt({id:"next",next_payment_date:"2026-02-20"})],debtPayments:[payment]};
  const ledger=buildDebtLedger(snapshot,workspaceJudgements(EMPTY_WORKSPACE_EXTRAS),today);
  expect(ledger.totals.nextThirtyDaysOre).toBe(3000);
  expect(ledger.items[0]?.nextPayment.overdue).toBe(true);
  expect(ledger.items[0]?.history).toMatchObject([{date:"2025-12-30",amountOre:2000,linkedToBank:false}]);
 });
 it("shows original settlement references without inventing a missing transaction date",()=>{
  const snapshot:FinanceSnapshot={...empty,planning:{documents:[],accounts:[],connections:[],settlements:[{obligation_id:"plan",transaction_id:"example-missing",amount_ore:3000}],obligations:[{id:"plan",kind:"klarna_payment_plan",status:"settled",period_start:null,period_end:null,charge_date:null,total_ore:3000,instalment_amount_ore:1000}]}};
  expect(buildDebtLedger(snapshot,rules,today).settled.find(i=>i.id==="obligation:plan")?.history).toMatchObject([{id:"example-missing",date:null,amountOre:3000,linkedToBank:true}]);
 });
 it("uses explicit counts or amortisation, never an unknown rate",()=>{
  expect(monthsRemaining(debt({plan_instalments_total:5}),2).months).toBe(3);
  expect(monthsRemaining(debt(),0).months).toBe(4);
  expect(monthsRemaining(debt({remaining_balance_ore:120000,instalment_amount_ore:10000,interest_rate_bps:1200}),0).months).toBe(13);
  expect(monthsRemaining(debt({remaining_balance_ore:120000,instalment_amount_ore:1000,interest_rate_bps:1200}),0)).toEqual({months:null,reason:"instalment does not cover interest"});
  expect(monthsRemaining(debt({interest_rate_bps:null}),0)).toEqual({months:null,reason:"needs review"});
 });
});
