import assert from "node:assert/strict";
import { test } from "node:test";
import { obligationHandler } from "./obligation-handler.ts";
import { validateObligationUpsert, obligationAccountingTotals } from "../../../packages/core/src/obligations.ts";
import { economicAmounts, transactionAccountingTotals, buildReconciliationPlan } from "../../../packages/core/src/reconciliation.ts";
import { buildDocumentCompleteness } from "../../../packages/core/src/source-documents.ts";
const uuid="00000000-0000-4000-8000-000000000901";
const base={kind:"klarna_monthly_invoice",status:"open",period_start:"2026-09-15",period_end:"2026-10-14",charge_date:"2026-10-28",total_ore:123400,note:"Synthetic evidence",sources:[{message_id:"synthetic-invoice",role:"primary"}],lines:[{kind:"purchase",merchant:"Synthetic shop",amount_ore:123400,order_ref:"synthetic-ref"}],settlements:[]};
const request=(body,token="synthetic-owner")=>new Request("https://example.invalid/upsert",{method:"POST",headers:token?{authorization:"Bearer "+token}:{"x-bank-sync-secret":"synthetic-cron"},body:JSON.stringify(body)});
test("authentication and owner injection: reject missing/invalid token before writes",async()=>{
 let saved=0;
 const handler=obligationHandler(async token=>token==="synthetic-owner"?{userId:"owner"}:null,async(owner,body)=>{saved++;assert.equal(owner.userId,"owner");assert.equal(body.user_id,undefined);assert.equal(body.created_by,"grok");return {id:uuid};});
 for(const token of ["","invalid"])assert.equal((await handler(request(base,token))).status,401);
 assert.equal(saved,0);
 assert.equal((await handler(request({...base,user_id:"other",created_by:"auto"}))).status,200);
 assert.equal(saved,1);
});
test("reject amounts, line sums, status, primary evidence and duplicate references before database writes",async()=>{
 let saved=0;
 const handler=obligationHandler(async()=>({userId:"owner"}),async()=>{saved++;return {};});
 const invalid=[{...base,total_ore:1234.5},{...base,total_ore:123501},{...base,status:"settled"},{...base,sources:[{message_id:"synthetic-invoice",role:"supporting"}]},{...base,total_ore:246800,lines:[...base.lines,...base.lines]}];
 for(const input of invalid)assert.equal((await handler(request(input))).status,400);
 assert.equal(saved,0);
});
test("context checks source, invoice period, order reference and full bank amount; accepts fee and partial payment",()=>{
 const ctx={documents:[{id:"doc",provider_message_id:"synthetic-invoice"}],obligations:[],sources:[],lines:[],settlements:[],transactions:[{id:uuid,amount_ore:50000,direction:"expense",bank_account_id:"bank"}]};
 const amended={...base,total_ore:129400,status:"partial",lines:[...base.lines,{kind:"fee",merchant:"Synthetic fee",amount_ore:6000}],settlements:[{transaction_id:uuid,amount_ore:50000,kind:"klarna_invoice_payment"}]};
 assert.equal(validateObligationUpsert(amended,ctx).total_ore,129400);
 assert.throws(()=>validateObligationUpsert({...amended,settlements:[{...amended.settlements[0],amount_ore:49999}]},ctx),/Settlement amount must equal/);
 assert.throws(()=>validateObligationUpsert(amended,{...ctx,documents:[]}),/Source document not ingested/);
 assert.throws(()=>validateObligationUpsert(amended,{...ctx,lines:[{obligation_id:uuid,order_ref:"synthetic-ref"}]}),/Order reference already used/);
 assert.throws(()=>validateObligationUpsert(amended,{...ctx,obligations:[{id:uuid,kind:base.kind,period_start:base.period_start,period_end:base.period_end}]}),/Invoice period already exists/);
});
test("invoice and pay-now lines count once, settlements cannot be auto-reconciled",()=>{
 const rows=[129400,45900].map((amount_ore,index)=>({id:String(index),user_id:"owner",amount_ore,direction:"expense",transaction_date:"2026-11-20",description:"KLARNA synthetic",category:"other",bank_account_id:"hb",accounting_role:"settlement",accounting_role_source:"grok"}));
 const lines=[{id:"a",obligation_id:"invoice",merchant:"Synthetic",amount_ore:123400,spend_date:"2026-10-02"},{id:"fee",obligation_id:"invoice",merchant:"Synthetic",amount_ore:6000,spend_date:"2026-10-28"},{id:"b",obligation_id:"pay-now",merchant:"Synthetic",amount_ore:45900,spend_date:"2026-11-16"}];
 assert.equal(economicAmounts(rows[0]).expenseOre,0);
 assert.equal(transactionAccountingTotals(rows,lines).expenseOre,175300);
 assert.equal(transactionAccountingTotals(rows,lines).settlementsOre,175300);
 assert.equal(obligationAccountingTotals(lines,"2026-10-01","2026-10-31").expenseOre,129400);
 const plan=buildReconciliationPlan(rows,[{id:"hb",connection_id:"h",name:"Synthetic cash",currency:"SEK"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}]);
 assert.equal(plan.links.length,0);assert.equal(plan.roles.length,0);assert.equal(plan.pending_ids.length,0);assert.equal(plan.reviews.length,0);
});
test("completeness distinguishes present October, missing November, interpreted/ignored, settled and possible payments",()=>{
 const docs=["invoice","ignored","new"].map(id=>({id,provider_message_id:"synthetic-"+id,content_hash:"a".repeat(64),sender:"synthetic@example.invalid",subject:"Synthetic",received_at:"2026-10-15T00:00:00Z"}));
 const tx=(id,description,extra={})=>({id,bank_account_id:"hb",direction:"expense",amount_ore:50000,transaction_date:"2026-11-20",description,...extra});
 const state={obligations:[{id:"obligation",kind:base.kind,status:"partial",period_start:base.period_start,period_end:base.period_end,total_ore:123400},{id:"ignore",kind:"ignore",status:"ignored",period_start:null,period_end:null,total_ore:0}],sources:[{obligation_id:"obligation",source_document_id:"invoice"},{obligation_id:"ignore",source_document_id:"ignored"}],settlements:[{obligation_id:"obligation",transaction_id:"covered",amount_ore:50000}]};
 const {report,reviews}=buildDocumentCompleteness(docs,[tx("primary","Klarna*Synthetic"),tx("possible","K*Synthetic"),tx("covered","K*Klarna"),tx("refund","Klarna refund",{direction:"income"})],[{id:"hb",connection_id:"h"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}],"2026-12-01",{from:"2026-10"},state);
 assert.deepEqual(report.expected_invoice_periods,[{period_start:"2026-09-15",period_end:"2026-10-14",status:"present",obligation_id:"obligation"},{period_start:"2026-10-15",period_end:"2026-11-14",status:"missing"}]);
 assert.deepEqual(report.ingested_message_ids,["synthetic-invoice","synthetic-ignored","synthetic-new"]);
 assert.deepEqual(report.uninterpreted_documents.map(d=>d.id),["new"]);
 assert.equal(report.counts.interpreted,1);assert.equal(report.counts.ignored,1);assert.equal(report.open_obligations[0].remaining_ore,73400);
 assert.deepEqual(report.unexplained_bank_payments.map(p=>p.id),["primary"]);assert.deepEqual(report.possible_klarna_settlements.map(p=>p.id),["possible"]);
 assert.ok(reviews.some(q=>q.type==="klarna_refund_unmodelled"&&q.blocking));
 assert.ok(!reviews.some(q=>q.item_key==="missing_klarna_invoice:2026-09-15:2026-10-14"));
});

test("replacement fields survive authenticated edge validation",async()=>{
 const handler=obligationHandler(async()=>({userId:"owner"}),async(_,body)=>{
   assert.equal(body.replace,true);assert.equal(body.expected_revision,1);assert.equal(body.revision_source_message_id,"synthetic-invoice");
   return {revision:2};
 });
 const replacement={...base,obligation_id:uuid,replace:true,expected_revision:1,revision_source_message_id:"synthetic-invoice",total_ore:123454};
 assert.equal((await handler(request(replacement))).status,200);
 assert.equal((await handler(request({...replacement,expected_revision:null}))).status,400);
});

test("edge validation retains explicit plan schedule, rejects invoice instalment metadata",async()=>{
 const handler=obligationHandler(async()=>({userId:"owner"}),async(_,body)=>{assert.equal(body.instalment_amount_ore,10000);assert.equal(body.charge_date,"2026-11-15");return {};});
 assert.equal((await handler(request({...base,kind:"klarna_payment_plan",instalment_amount_ore:10000,charge_date:"2026-11-15"}))).status,200);
 assert.equal((await handler(request({...base,instalment_amount_ore:10000}))).status,400);
});
