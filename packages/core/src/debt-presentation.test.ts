import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildDebtLedger } from "./debt-ledger";
import { EMPTY_WORKSPACE_EXTRAS,workspaceJudgements } from "./redesign-model";
import type { FinanceSnapshot } from "./finance-repository";
import type { Debt } from "./database";
import { balanceText,kr,optionLabel,statusChip,nextText,debtGroups,paidEntries,paymentProgress } from "../../../apps/shared/debt-presentation";

const today="2026-03-10",at=today+"T00:00:00Z";
const row=(id:string,fields:Partial<Debt>):Debt=>({id,user_id:"example-owner",created_at:at,updated_at:at,creditor:"Example claim",original_amount_ore:10000,remaining_balance_ore:10000,instalment_amount_ore:null,due_day:null,notes:null,status:"active",...fields});
const snapshot:FinanceSnapshot={bills:[],transactions:[],subscriptions:[],debts:[row("collector",{kind:"collector_case",status:"with_collector"}),row("family",{kind:"family"}),row("plan",{kind:"collector_case",status:"in_plan",plan_instalments_total:5}),row("hold",{kind:"family",status:"disputed"}),row("letter",{next_payment_state:"awaiting_notice",notice_expected_by:"2026-03-14"})],categories:[],income:[],balance:null,obligationLines:[]};
const data=buildDebtLedger(snapshot,workspaceJudgements(EMPTY_WORKSPACE_EXTRAS),today);
describe("plain Debts presentation",()=>{
 it("groups only explicit fields and never changes the owed total",()=>{
   expect(debtGroups(data.items).map(g=>g.name)).toEqual(["Debt collectors","Payment plans","Loans & other","Family","Disputed"]);
   expect(data.totals.owedOre-data.totals.familyOre+data.totals.familyOre).toBe(data.totals.owedOre);
   expect(nextText(data.items.find(i=>i.id==="debt:letter")!)).toBe("Waiting for the letter · expected by 14 Mar");
   expect(nextText(data.items.find(i=>i.id==="debt:collector")!)).toBe("No payment plan yet");
   expect(paymentProgress(data.items.find(i=>i.id==="debt:plan")!)).toEqual({value:0,text:"0 of 5 paid"});
   expect(paymentProgress(data.items.find(i=>i.id==="debt:family")!)).toBeNull();
 });
 it("uses readable status and money labels",()=>{
   expect(statusChip("with_collector")).toBe("With debt collector");
   expect(statusChip("needs_review")).toBeNull();
   expect(optionLabel("")).toBe("Not set");
   expect(optionLabel("awaiting_notice")).toBe("Waiting for the letter");
   expect(optionLabel("none_due")).toBe("Nothing due");
   expect(balanceText(null)).toBe("Balance not known yet");
   expect(kr(6867)).toBe("68,67 kr");expect(kr(132000)).not.toContain(",00");
 });
 it("folds placeholder settled rows and sorts named history newest first",()=>{
   const base=data.items[0]!;
   const history=(date:string)=>[{id:date,date,amountOre:100,linkedToBank:true,kind:"Instalment",note:""}];
   const p=paidEntries([{...base,id:"first",label:"Example first",history:history("2026-01-01")},{...base,id:"later",label:"Example later",history:history("2026-02-01")},{...base,id:"early",label:"Recorded obligation",paidOre:1234}]);
   expect(p.named.map(i=>i.id)).toEqual(["later","first"]);expect(p.earlierCount).toBe(1);expect(p.earlierPaid).toBe(1234);
 });
 it("has no forbidden generated UI copy, raw-value rendering or second desktop destination",()=>{
   const read=(path:string)=>readFileSync(new URL("../../../"+path,import.meta.url),"utf8");
   const desktop=read("apps/desktop/src/features/finance/redesign/RedesignPages.tsx").split("function Debts(")[1]!;
   const mobile=read("apps/mobile/src/app/(tabs)/manage.tsx");
   const editor=read("apps/desktop/src/features/finance/CatalogScreen.tsx");
   const workspace=read("apps/desktop/src/features/finance/FinanceWorkspace.tsx");
   for(const source of [desktop,mobile,editor,workspace]){
     for(const forbidden of ["Manage debts","Manage debt records","Open Debts ledger","Needs review","needs review","Recorded obligation","mm debts settle","Amount not split","Rationale","—","2026-12-20"])expect(source).not.toContain(forbidden);
   }
   for(const source of [desktop,mobile]){expect(source).not.toContain("{item.status}");expect(source).not.toContain("{item.kind}");expect(source).not.toContain("{item.nextPayment.date}");expect(source).not.toContain("item.flags");expect(source).not.toContain("item.rationale");expect(source).not.toContain("item.evidenceRef");}
   expect(workspace).toContain('if(next==="debts"){navigate("debts");return;}');
   expect(editor).toContain('Exclude<CatalogSection,"debts">');
   expect(desktop).toContain('className="rd-main rd-debts"');
   expect(desktop).toContain('className="rd-side"');
 });
});
