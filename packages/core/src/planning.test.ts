import type { ForecastAssumption } from "./assumptions";
import { describe,expect,it } from "vitest";
import { buildDue,buildSafeToSpend,nextPayday,type PaydayInput } from "./payday";
import { buildForecast } from "./forecast";
import { plannedObligations,planningBalance,type PlanningEvidence } from "./planning";
import { transactionAccountingTotals } from "./reconciliation";
import type { IncomeSource,Transaction } from "./database";

const today="2026-08-20",at=today+"T09:00:00Z";
const owned={id:"synthetic",user_id:"synthetic-owner",created_at:at,updated_at:at};
const income:IncomeSource={...owned,id:"certain",name:"Synthetic monthly income",amount_ore:30000,pay_day:31,active:true,category:"other-income",expected_date:"2026-08-30"};
const backpay:IncomeSource={...income,id:"uncertain",name:"Synthetic pending payment",frequency:"once",expected_date:"2026-08-22",uncertain:true,amount_ore:80000};
const invoice:PlanningEvidence["obligations"][number]={id:"invoice",kind:"klarna_monthly_invoice",status:"partial",period_start:"2026-07-15",period_end:"2026-08-14",charge_date:"2026-08-28",total_ore:10000};
const plan:PlanningEvidence["obligations"][number]={id:"plan",kind:"klarna_payment_plan",status:"partial",period_start:null,period_end:null,charge_date:"2026-08-24",total_ore:12500,instalment_amount_ore:4000};
const account:PlanningEvidence["accounts"][number]={id:"cash",connection_id:"bank",active:true,include_balance:true,currency:"SEK",last_balance_ore:20000,balance_at:at};
const evidence:PlanningEvidence={documents:[],obligations:[invoice,plan,{...plan,id:"paid",status:"settled"},{...plan,id:"ignored",kind:"ignore",status:"ignored",total_ore:0}],settlements:[
 {obligation_id:"invoice",transaction_id:"invoice-payment",amount_ore:3500},{obligation_id:"plan",transaction_id:"plan-payment",amount_ore:3000}],
 accounts:[account,{...account,id:"excluded",include_balance:false,last_balance_ore:999999},{...account,id:"alias",merged_into_account_id:"cash",last_balance_ore:999999}],
 connections:[{id:"bank",aspsp_name:"Synthetic bank",aspsp_country:"SE",status:"active",valid_until:"2026-12-01T00:00:00Z"}]};
const settlement:Transaction={...owned,id:"plan-payment",description:"Synthetic payment",direction:"expense",amount_ore:3000,transaction_date:"2026-08-19",category:"other",notes:null,bill_id:null,occurrence_date:null,bank_account_id:"cash",accounting_role:"settlement",accounting_role_source:"grok"};
const input:PaydayInput={bills:[],subscriptions:[],debts:[],transactions:[settlement],income:[income,backpay],planning:evidence,
 balance:{user_id:owned.user_id,amount_ore:20000,as_of:at,bank_balance_at:at,bank_balance_stale:false,balance_source:"bank"}};

describe("obligation-aware runway",()=>{
 it("reserves stated remaining balances, schedules only instalments and never counts matched payments as spend",()=>{
   expect(buildDue(input,today,30)).toMatchObject({totalOre:10500,warnings:[],items:[{id:"plan",amountOre:4000,dueDate:"2026-08-24"},{id:"invoice",amountOre:6500,dueDate:"2026-08-28"}]});
   expect(buildSafeToSpend(input,today)).toMatchObject({payday:"2026-08-30",dueOre:10500,knownCashAfterCommitmentsOre:9500,safeToSpendOre:9500,nextCertainIncomeOre:30000,status:"covered",uncertainIncome:[{id:"uncertain",amountOre:80000,expectedDate:"2026-08-22"}]});
   expect(transactionAccountingTotals([settlement],[])).toMatchObject({expenseOre:0,settlementsOre:3000});
   expect(plannedObligations(input,today,"2026-11-30").items.filter(i=>i.id==="plan").map(i=>[i.dueDate,i.amountOre])).toEqual([["2026-08-24",4000],["2026-09-24",4000],["2026-10-24",1500]]);
   expect(buildSafeToSpend(input,today)).toEqual(buildSafeToSpend(input,today));
 });
 it("keeps unknown invoices out of known sums but withholds a safe allowance",()=>{
   const missing={...input,planning:{...evidence,obligations:[plan]}};
   expect(buildDue(missing,today,30)).toMatchObject({totalOre:4000,warnings:[{code:"missing_invoice",periodStart:"2026-07-15",periodEnd:"2026-08-14",unknownAmountDue:true}]});
   expect(buildSafeToSpend(missing,today)).toMatchObject({status:"uncertain",dueOre:4000,knownCashAfterCommitmentsOre:16000,safeToSpendOre:null});
 });
 it("flags missing dates and instalments without inventing due items",()=>{
   const unknown={...input,planning:{...evidence,obligations:[invoice,{...plan,charge_date:null,instalment_amount_ore:null}]}};
   expect(buildDue(unknown,today,0)).toMatchObject({totalOre:0,warnings:[{code:"unknown_due_date",obligationId:"plan",remainingOre:9500,unknownAmountDue:true}]});
   const unscheduled={...input,planning:{...evidence,obligations:[invoice,{...plan,instalment_amount_ore:null}]}};
   expect(buildDue(unscheduled,today,30)).toMatchObject({totalOre:6500,warnings:[{code:"unknown_instalment_schedule",obligationId:"plan",remainingOre:9500,unknownAmountDue:true}]});
 });
 it("aggregates overdue instalments without replaying settled principal and clamps the anchor",()=>{
   const old={...input,planning:{...evidence,obligations:[{...plan,charge_date:"2026-01-31"}]}};
   const due=plannedObligations(old,"2026-03-01","2026-03-31");
   expect(due.items.map(i=>[i.dueDate,i.amountOre,i.overdue])).toEqual([["2026-01-31",8000,true],["2026-03-31",1500,false]]);
   expect(due.warnings[0]?.code).toBe("overdue_plan_schedule");
 });
 it("excludes uncertain and expired one-off incomes, honours future exact dates and restores monthly pay-day",()=>{
   expect(nextPayday([backpay],today)).toBeNull();
   expect(nextPayday([{...income,frequency:"once",expected_date:"2026-08-19"}],today)).toBeNull();
   expect(nextPayday([income],"2026-08-31")).toBe("2026-09-30");
   const runway=buildSafeToSpend({...input,income:[backpay]},today);
   expect(runway).toMatchObject({payday:null,safeToSpendOre:null,fallbackThrough:"2026-09-19",fallbackDueOre:10500,status:"uncertain"});
   const rows=buildForecast(input,today,3);
   expect(rows.map(r=>[r.incomeOre,r.uncertainIncomeOre,r.obligationsOre])).toEqual([[30000,80000,10500],[30000,0,4000],[30000,0,1500]]);
   expect(rows[0]?.items.find(i=>i.id==="uncertain")).toMatchObject({uncertain:true,date:"2026-08-22"});
 });
 it("uses only selected cash and never treats a partial/stale aggregate as a spending allowance",()=>{
   expect(planningBalance(input,today)).toMatchObject({amount_ore:20000,balance_source:"bank",bank_balance_stale:false});
   const changed={...input,planning:{...evidence,accounts:[{...account,last_balance_ore:18000}]}};
   expect(buildSafeToSpend(changed,today)).toMatchObject({balance:{amount_ore:18000},balanceNeedsReview:true,safeToSpendOre:null,status:"uncertain"});
   const partial={...input,balance:null,planning:{...evidence,accounts:[account,{...account,id:"missing",last_balance_ore:null,balance_at:null}]}};
   expect(buildSafeToSpend(partial,today)).toMatchObject({balance:null,safeToSpendOre:null,status:"uncertain"});
 });
 it("distinguishes known cash shortfall and reserves same-day commitments conservatively",()=>{
   const sameDay={...input,planning:{...evidence,obligations:[{...invoice,charge_date:"2026-08-30"},plan]}};
   expect(buildSafeToSpend(sameDay,today)).toMatchObject({dueOre:4000,sameDayDueOre:6500,knownCashAfterCommitmentsOre:16000,safeToSpendOre:9500});
   const low={...input,balance:{...input.balance!,amount_ore:1000},planning:{...evidence,accounts:[{...account,last_balance_ore:1000}]}};
   expect(buildSafeToSpend(low,today)).toMatchObject({dueOre:10500,knownCashAfterCommitmentsOre:-9500,safeToSpendOre:-9500,status:"shortfall"});
 });
});

const assumption:ForecastAssumption={...owned,id:"a1",assumption_id:"a",revision:1,name:"Synthetic invoice expectation",direction:"outflow",expected_date:"2026-08-27",min_amount_ore:5000,max_amount_ore:7500,confidence:"likely",rationale:"Accountant reviewed three statements",evidence_ref:"synthetic-source",source_document_id:null,invoice_period_end:"2026-08-14",review_date:"2026-08-25",expires_on:"2026-09-01",status:"active",created_by:"grok"};
describe("accountant-authored assumptions",()=>{
 it("combines facts and explicit ranges without estimating, counting pending income as cash, or clearing missing evidence",()=>{
   const inflow:ForecastAssumption={...assumption,id:"b1",assumption_id:"b",name:"Synthetic pending backpay",direction:"inflow",invoice_period_end:null,expected_date:"2026-08-23",min_amount_ore:20000,max_amount_ore:30000,confidence:"uncertain"};
   const missing={...input,planning:{...evidence,obligations:[plan]},assumptions:[assumption,inflow]};
   const due=buildDue(missing,today,30);
   expect(due).toMatchObject({totalOre:4000,assumptions:[{assumption_id:"a",min_amount_ore:5000,max_amount_ore:7500}],warnings:[{code:"missing_invoice",unknownAmountDue:true}]});
   const runway=buildSafeToSpend(missing,today);
   expect(runway).toMatchObject({payday:"2026-08-30",dueOre:4000,safeToSpendOre:null,knownCashAfterCommitmentsOre:16000,status:"uncertain"});
   expect(runway.assumptionScenarios.map(s=>[s.confidence,s.minProjectedOre,s.maxProjectedOre])).toEqual([["certain",16000,16000],["likely",8500,11000],["uncertain",28500,41000]]);
   expect(runway.assumptions.map(a=>a.assumption_id)).toEqual(["b","a"]);
   const month=buildForecast(missing,today,1)[0]!;
   expect(month.expenseOre).toBe(4000);
   expect(month.assumptionScenarios.map(s=>[s.minProjectedOre,s.maxProjectedOre])).toEqual([[26000,26000],[18500,21000],[38500,51000]]);
 });
 it("only uses the current revision; suppresses invoice assumption once actual evidence exists",()=>{
   const revised={...assumption,id:"a2",revision:2,min_amount_ore:6000,max_amount_ore:8000};
   const missing={...input,planning:{...evidence,obligations:[plan]},assumptions:[revised,assumption]};
   expect(buildDue(missing,today,30).assumptions).toMatchObject([{revision:2,min_amount_ore:6000}]);
   expect(buildDue({...input,assumptions:[revised,assumption]},today,30)).toMatchObject({totalOre:10500,assumptions:[],warnings:[{code:"assumption_superseded_by_fact"}]});
   expect(buildDue({...missing,assumptions:[assumption,{...revised,status:"withdrawn"}]},today,30).assumptions).toEqual([]);
   expect(buildDue({...missing,assumptions:[{...revised,review_date:"2026-08-19",expires_on:"2026-08-19"}]},today,30)).toMatchObject({assumptions:[],warnings:[{code:"missing_invoice"},{code:"assumption_stale",unknownAmountDue:true}]});
 });
 it("can establish next certain income from an explicit dated assumption without crediting it before receipt",()=>{
   const certain:ForecastAssumption={...assumption,name:"Synthetic certain receipt",direction:"inflow",confidence:"certain",invoice_period_end:null,expected_date:"2026-08-26",min_amount_ore:10000,max_amount_ore:12000};
   const result=buildSafeToSpend({...input,income:[],assumptions:[certain]},today);
   expect(result).toMatchObject({payday:"2026-08-26",nextCertainIncomeOre:10000,nextCertainIncomeMaxOre:12000,dueOre:4000,safeToSpendOre:16000});
   expect(result.assumptionScenarios.every(s=>s.minInflowOre===0&&s.minProjectedOre===16000)).toBe(true);
 });
});

describe("v2.11 income ranges, overrides and confirmed invoices",()=>{
 it("uses the low end as baseline and honours first payment plus month overrides",()=>{
   const ranged:IncomeSource={...income,amount_ore:16456,max_amount_ore:18404,first_payment_on:"2026-09-05",expected_date:null,pay_day:25};
   expect(buildForecast({...input,income:[ranged]},today,2).map(r=>[r.incomeOre,r.incomeUpsideOre,r.items.find(i=>i.source==="income")?.date])).toEqual([[0,0,undefined],[16456,1948,"2026-09-05"]]);
   const overridden=buildForecast({...input,income:[ranged],incomeOverrides:[{id:"o1",user_id:owned.user_id,income_source_id:ranged.id,occurrence_month:"2026-09",occurrence_date:null,amount_ore:3910,max_amount_ore:null,uncertain:false,skip:false,note:"Hours not known",rationale:"Accountant override",created_by:"grok",created_at:at,updated_at:at}]},today,2);
   expect(overridden[1]?.incomeOre).toBe(3910);
   expect(nextPayday([ranged],"2026-08-20")).toBe("2026-09-05");
 });
 it("clears missing-invoice warnings after a confirmed no-invoice resolution",()=>{
   const missing={...input,planning:{...evidence,obligations:[plan]}};
   expect(buildDue(missing,today,30).warnings.some(w=>w.code==="missing_invoice")).toBe(true);
   expect(buildDue({...missing,invoicePeriodResolutions:[{id:"r1",user_id:owned.user_id,period_start:"2026-07-15",period_end:"2026-08-14",resolution:"no_invoice",rationale:"Checked Klarna app",evidence_note:"No invoice issued",created_by:"grok",created_at:at,updated_at:at}]},today,30).warnings.some(w=>w.code==="missing_invoice")).toBe(false);
 });
 it("counts an awaiting-notice debt on the accountant payable-by date",()=>{
   const waiting={id:"letter",user_id:owned.user_id,created_at:at,updated_at:at,creditor:"Synthetic collector",original_amount_ore:132000,remaining_balance_ore:132000,instalment_amount_ore:null,due_day:null,notes:null,next_payment_state:"awaiting_notice" as const,notice_expected_by:"2026-08-25"};
   expect(buildDue({...input,debts:[waiting]},today,10).items.some(i=>i.id==="letter"&&i.dueDate==="2026-08-25"&&i.amountOre===132000)).toBe(true);
   expect(buildDue({...input,debts:[waiting]},today,10).warnings.some(w=>w.code==="unknown_debt_date")).toBe(false);
 });
});
