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
