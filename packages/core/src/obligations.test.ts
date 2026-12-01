import { describe,expect,it } from "vitest";
import { validateObligationUpsert, obligationAccountingTotals, type ObligationValidationContext, type ObligationSpend } from "./obligations";
import { economicAmounts, transactionAccountingTotals, buildReconciliationPlan, type ReconciliationTransaction } from "./reconciliation";
import { summarize } from "./data-access";
import { monthlySummary } from "./cash-flow";
import type { Transaction } from "./database";
const id="00000000-0000-4000-8000-000000000901",other="00000000-0000-4000-8000-000000000902",txId="00000000-0000-4000-8000-000000000903";
const base={kind:"klarna_monthly_invoice",status:"open",period_start:"2026-09-15",period_end:"2026-10-14",charge_date:"2026-10-28",total_ore:123400,currency:"SEK",note:"Synthetic evidence",sources:[{message_id:"synthetic-invoice",role:"primary"}],lines:[{kind:"purchase",merchant:"Synthetic merchant",amount_ore:123400,order_ref:"synthetic-ref",order_date:"2026-10-02"}],settlements:[]};
const context:ObligationValidationContext={documents:[{id:"doc",provider_message_id:"synthetic-invoice"},{id:"fee",provider_message_id:"synthetic-fee"}],obligations:[],sources:[],lines:[],settlements:[],transactions:[{id:txId,amount_ore:129400,direction:"expense",bank_account_id:"hb"},{id:other,amount_ore:50000,direction:"expense",bank_account_id:"hb"}]};
const fee={kind:"fee",merchant:"Synthetic provider",amount_ore:6000,note:"Synthetic reminder"};
const settlement={transaction_id:txId,amount_ore:129400,kind:"klarna_invoice_payment"};
describe("hard obligation invariants",()=>{
 it("requires line total including fee and supports integer strings",()=>{
   expect(()=>validateObligationUpsert({...base,total_ore:129400})).toThrow("Line amounts must equal");
   const amended=validateObligationUpsert({...base,total_ore:"129400",lines:[...base.lines,fee]});
   expect(amended.total_ore).toBe(129400);
   expect(amended.lines[1]?.amount_ore).toBe(6000);
 });
 it("validates complete, partial and open settlements against bank amounts",()=>{
   const settled={...base,total_ore:129400,status:"settled",lines:[...base.lines,fee],settlements:[settlement]};
   expect(validateObligationUpsert(settled,context).settlements).toHaveLength(1);
   expect(()=>validateObligationUpsert({...settled,settlements:[{...settlement,amount_ore:129400}]},{...context,transactions:[{id:txId,amount_ore:129401,direction:"expense",bank_account_id:"hb"}]})).toThrow("Settlement amount must equal");
   const part={...base,settlements:[{transaction_id:other,amount_ore:50000,kind:"klarna_instalment"}]};
   expect(validateObligationUpsert({...part,status:"partial"},context).status).toBe("partial");
   expect(()=>validateObligationUpsert({...part,status:"settled"},context)).toThrow("Settlement totals");
   expect(()=>validateObligationUpsert(part,context)).toThrow("Settlement totals");
   expect(()=>validateObligationUpsert(settled,{...context,transactions:[]})).toThrow("Bank transaction not found");
   expect(()=>validateObligationUpsert(settled,{...context,transactions:[{id:txId,amount_ore:129400,direction:"income",bank_account_id:"hb"}]})).toThrow("Settlement must be an expense");
 });
 it("rejects duplicated order refs, source and invoice period, and payment reuse",()=>{
   expect(()=>validateObligationUpsert({...base,total_ore:246800,lines:[...base.lines,...base.lines]})).toThrow("Order reference already used");
   expect(()=>validateObligationUpsert(base,{...context,lines:[{obligation_id:other,order_ref:"synthetic-ref"}]})).toThrow("Order reference already used");
   expect(()=>validateObligationUpsert(base,{...context,obligations:[{id,kind:"klarna_monthly_invoice",period_start:base.period_start,period_end:base.period_end}]})).toThrow("Invoice period already exists");
   expect(()=>validateObligationUpsert(base,{...context,documents:[]})).toThrow("Source document not ingested");
   expect(()=>validateObligationUpsert(base,{...context,sources:[{obligation_id:other,source_document_id:"doc"}]})).toThrow("Source document already used");
   expect(()=>validateObligationUpsert({...base,total_ore:129400,status:"settled",lines:[...base.lines,fee],settlements:[settlement]},{...context,settlements:[{obligation_id:other,transaction_id:txId}]})).toThrow("Bank transaction already settled");
 });
 it("rejects noninteger/unsafe amounts, unknown fields, invalid periods, missing evidence and ignores owner injection",()=>{
   for(const total_ore of [1234.5,"1234.5",Number.MAX_SAFE_INTEGER+1,"1e3",null])expect(()=>validateObligationUpsert({...base,total_ore})).toThrow("Amounts must be integer öre.");
   expect(()=>validateObligationUpsert({...base,currency:"EUR"})).toThrow("Currency must be SEK");
   expect(()=>validateObligationUpsert({...base,period_end:"2026-02-30"})).toThrow("Invalid invoice period");
   expect(()=>validateObligationUpsert({...base,period_start:null})).toThrow("Invalid invoice period");
   expect(()=>validateObligationUpsert({...base,note:" "})).toThrow("Obligation note is required");
   expect(()=>validateObligationUpsert({...base,sources:[{message_id:"synthetic-invoice",role:"supporting"}]})).toThrow("Exactly one primary");
   expect(()=>validateObligationUpsert({...base,lines:[{...base.lines[0],merchant:""}]})).toThrow();
   expect(()=>validateObligationUpsert({...base,kind:"ignore",status:"ignored",ignore_reason:"Synthetic non-payable"})).toThrow();
   expect(validateObligationUpsert({kind:"ignore",status:"ignored",total_ore:0,sources:base.sources,lines:[],settlements:[],ignore_reason:"Synthetic non-payable",note:"Checked"})).toMatchObject({kind:"ignore",status:"ignored",total_ore:0});
   expect(validateObligationUpsert({...base,user_id:other,created_by:"auto"})).not.toHaveProperty("user_id");
   expect(validateObligationUpsert({...base,user_id:other,created_by:"auto"}).created_by).toBe("grok");
 });
});
describe("settlement economic totals",()=>{
 const tx=(id:string,amount_ore:number):ReconciliationTransaction=>({id,user_id:"synthetic-owner",amount_ore,direction:"expense",transaction_date:"2026-11-20",description:"KLARNA synthetic",category:"other",bank_account_id:"hb",accounting_role:"settlement",accounting_role_source:"grok",reconciliation_pending:false});
 const rows=[tx("invoice-payment",129400),tx("pay-now-payment",45900)];
 const lines:ObligationSpend[]=[
   {id:"line-a",obligation_id:"invoice",merchant:"Synthetic merchant",amount_ore:123400,spend_date:"2026-10-02"},
   {id:"fee",obligation_id:"invoice",merchant:"Synthetic provider",amount_ore:6000,spend_date:"2026-10-28"},
   {id:"line-b",obligation_id:"pay-now",merchant:"Synthetic shop",amount_ore:45900,spend_date:"2026-11-16"},
 ];
 it("counts purchases and fees once and discounts negatively, not the bank payments",()=>{
   expect(economicAmounts(rows[0]!)).toEqual({incomeOre:0,expenseOre:0});
   expect(transactionAccountingTotals(rows,lines)).toMatchObject({expenseOre:175300,settlementsOre:175300,obligationSpendOre:175300,incomeOre:0});
   expect(obligationAccountingTotals(lines,"2026-10-01","2026-10-31")).toEqual({expenseOre:129400,count:2});
   const typed=rows as unknown as Transaction[];
   expect(monthlySummary(typed,"2026-10",lines).expenseOre).toBe(129400);
   expect(monthlySummary(typed,"2026-11",lines).expenseOre).toBe(45900);
   expect(summarize(rows,"month",[],[],lines).map(row=>[row.key,row.expenseOre])).toEqual([["2026-10",129400],["2026-11",45900]]);
   expect(transactionAccountingTotals(rows,[...lines,{...lines[0]!,id:"discount",amount_ore:-400}]).expenseOre).toBe(174900);
 });
 it("auto reconciliation cannot reset or match a settlement even if a stale pending bit exists",()=>{
   const result=buildReconciliationPlan(rows,[{id:"hb",connection_id:"h",name:"Synthetic bank",currency:"SEK"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}]);
   expect(result.links).toEqual([]);expect(result.roles).toEqual([]);expect(result.pending_ids).toEqual([]);
   expect(result.reviews.filter(r=>r.type==="unmatched_klarna_payment")).toEqual([]);
   expect(economicAmounts({...rows[0]!,reconciliation_pending:true}).expenseOre).toBe(0);
 });
});

describe("revision replacement and rounding",()=>{
 it("requires the existing ID, expected revision and cited evidence",()=>{
   const replacement={...base,obligation_id:id,replace:true,expected_revision:2,revision_source_message_id:"synthetic-invoice"};
   expect(validateObligationUpsert(replacement)).toMatchObject({replace:true,expected_revision:2,revision_source_message_id:"synthetic-invoice"});
   expect(()=>validateObligationUpsert({...replacement,expected_revision:null})).toThrow("Replacement requires an obligation ID and expected revision.");
   expect(()=>validateObligationUpsert({...replacement,revision_source_message_id:"other"})).toThrow("Replacement requires cited revision evidence.");
   expect(()=>validateObligationUpsert({...replacement,replace:false})).toThrow("Expected revision requires replacement mode.");
 });
 it("accepts signed rounding within 100 öre but never relaxes settlements",()=>{
   for(const delta of [-100,-9,0,54,100])expect(validateObligationUpsert({...base,total_ore:123400+delta}).total_ore).toBe(123400+delta);
   for(const delta of [-101,101])expect(()=>validateObligationUpsert({...base,total_ore:123400+delta})).toThrow("Line amounts must equal");
   expect(()=>validateObligationUpsert({...base,status:"settled",total_ore:123454,settlements:[{...settlement,amount_ore:123400}]})).toThrow("Settlement totals");
 });
});

describe("evidenced payment plan schedule",()=>{
 it("accepts integer monthly instalments only on plans with a next unpaid due date",()=>{
   const planned={...base,kind:"klarna_payment_plan",instalment_amount_ore:10000,charge_date:"2026-11-15"};
   expect(validateObligationUpsert(planned)).toMatchObject({instalment_amount_ore:10000,charge_date:"2026-11-15"});
   expect(()=>validateObligationUpsert({...planned,instalment_amount_ore:0})).toThrow("Instalment schedule requires");
   expect(()=>validateObligationUpsert({...planned,instalment_amount_ore:10.1})).toThrow("Amounts must be integer");
   expect(()=>validateObligationUpsert({...planned,charge_date:null})).toThrow("Instalment schedule requires");
   expect(()=>validateObligationUpsert({...base,instalment_amount_ore:10000})).toThrow("Instalment schedule requires");
   expect(validateObligationUpsert(base)).not.toHaveProperty("instalment_amount_ore");
   expect(validateObligationUpsert({...planned,instalment_amount_ore:null})).toMatchObject({instalment_amount_ore:null});
 });
});
