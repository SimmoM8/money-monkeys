import { describe,it,expect } from "vitest";
import { buildDebtLedger } from "./debt-ledger";
import { debtUpcomingPayments } from "./debt-upcoming";
import { workspaceJudgements,EMPTY_WORKSPACE_EXTRAS } from "./redesign-model";
import type { FinanceSnapshot } from "./finance-repository";
import type { Debt } from "./database";
const today="2026-03-10",at=today+"T00:00:00Z";
const owned={id:"example",user_id:"owner",created_at:at,updated_at:at};
const debt=(id:string,fields:Partial<Debt>):Debt=>({...owned,id,creditor:"Example claim",original_amount_ore:10000,remaining_balance_ore:10000,instalment_amount_ore:null,due_day:null,notes:null,status:"active",...fields});
const extras=EMPTY_WORKSPACE_EXTRAS,j=workspaceJudgements(extras);
function calculate(debts:Debt[],payday=true){
 const s:FinanceSnapshot={bills:[],transactions:[],subscriptions:[],debts,categories:[],income:payday?[{...owned,name:"Example income",amount_ore:50000,pay_day:21,category:"other",active:true}]:[],balance:null,obligationLines:[]};
 return debtUpcomingPayments(buildDebtLedger(s,j,today),s,today,j,extras);
}
describe("page-only upcoming payments",()=>{
 it("counts letters regardless of expected date, orders overdue first and uses the actual payday",()=>{
 const r=calculate([debt("letter",{next_payment_state:"awaiting_notice",notice_expected_by:"2026-04-04"}),debt("undated",{next_payment_state:"awaiting_notice"}),debt("late",{next_payment_state:"scheduled",next_payment_date:"2026-03-04",next_payment_ore:2000}),debt("payday",{next_payment_state:"scheduled",next_payment_date:"2026-03-21",next_payment_ore:1000}),debt("later",{next_payment_state:"scheduled",next_payment_date:"2026-03-22"}),debt("hold",{status:"disputed",next_payment_state:"awaiting_notice"}),debt("none",{next_payment_state:"none_due"}),debt("paid",{status:"settled",remaining_balance_ore:0})]);
 expect(r.payday).toBe("2026-03-21");
 expect(r.dueOre).toBe(3000);expect(r.awaitingOre).toBe(0);expect(r.pendingDateOre).toBe(10000);
 expect(r.payments.map(p=>p.debtId)).toEqual(["debt:late","debt:payday","debt:later","debt:letter","debt:undated"]);
 });
 it("includes monthly instalments and uses month end without payday",()=>{
 const r=calculate([debt("plan",{next_payment_state:"scheduled",next_payment_date:"2026-03-15",next_payment_ore:1000,instalment_amount_ore:1000,plan_frequency:"monthly"})],false);
 expect(r.payday).toBeNull();expect(r.dueOre).toBe(1000);expect(r.payments.map(p=>p.date)).toEqual(["2026-03-15","2026-04-15"]);
 });
});
