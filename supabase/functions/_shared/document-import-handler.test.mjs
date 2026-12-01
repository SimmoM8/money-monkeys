import assert from "node:assert/strict";
import { test } from "node:test";
import { documentImportHandler } from "./document-import-handler.ts";
import { DOCUMENT_CONFLICT, canonicalDocumentBytes, buildDocumentCompleteness, klarnaSeInvoicePeriodContaining, prepareSourceDocuments } from "../../../packages/core/src/source-documents.ts";

const input={message_id:"<synthetic@example.invalid>",sender:"synthetic@example.invalid",received_at:"2026-10-15T08:22:00+02:00",subject:"Synthetic invoice",body_text:"synthetic evidence"};
const request=(body,token="synthetic-owner")=>new Request("https://example.invalid/import",{method:"POST",headers:token?{authorization:"Bearer "+token}:{"x-bank-sync-secret":"synthetic-cron"},body:JSON.stringify(body)});
test("missing and invalid Bearer are 401 before writes, cron header cannot authenticate",async()=>{
 let saved=0;
 const handler=documentImportHandler(async token=>token==="synthetic-owner"?{userId:"owner"}:null,async()=>{saved++;return {results:[]};});
 for(const token of ["","invalid"])assert.equal((await handler(request(input,token))).status,401);
 assert.equal(saved,0);
});
test("owner JWT context and canonical payload ignore injected user_id and hash",async()=>{
 const handler=documentImportHandler(async()=>({userId:"owner"}),async(owner,rows)=>{
   assert.equal(owner.userId,"owner");
   assert.equal(rows[0].user_id,undefined);
   assert.equal(rows[0].content_hash.length,64);
   assert.equal(rows[0].ingested_by,"grok");
   assert.equal(new TextDecoder().decode(canonicalDocumentBytes(rows[0])),"synthetic@example.invalid\n2026-10-15T06:22:00Z\nSynthetic invoice\nsynthetic evidence\n");
   return {results:[{message_id:input.message_id,id:"synthetic-id",inserted:true,content_hash:rows[0].content_hash}]};
 });
 const response=await handler(request({...input,user_id:"different-owner",content_hash:"fake",ingested_by:"user"}));
 assert.equal(response.status,200);
 assert.equal((await response.json()).results[0].inserted,true);
});
test("maps the actual persistence contract to 200 idempotent and 409 hash conflict without leaking bodies",async()=>{
 const existing=(await prepareSourceDocuments(input))[0];
 const handler=documentImportHandler(async()=>({userId:"owner"}),async(_,rows)=>{
   const same=rows[0].content_hash===existing.content_hash;
   const evidence={message_id:input.message_id,id:"synthetic-id",content_hash:existing.content_hash};
   return same?{results:[{...evidence,inserted:false}]}:{error:DOCUMENT_CONFLICT,conflicts:[evidence]};
 });
 const repeat=await handler(request(input));assert.equal(repeat.status,200);assert.equal((await repeat.json()).results[0].inserted,false);
 const changed=await handler(request({...input,body_text:"changed private body"}));assert.equal(changed.status,409);
 const json=await changed.json();assert.equal(json.error,DOCUMENT_CONFLICT);assert.equal(json.conflicts[0].content_hash,existing.content_hash);
 assert.equal(JSON.stringify(json).includes("changed private body"),false);
});
test("invalid payload rejects before persistence; unexpected failure is fixed and safe",async()=>{
 let calls=0;
 const handler=documentImportHandler(async()=>({userId:"owner"}),async()=>{calls++;throw new Error("synthetic private detail");});
 assert.equal((await handler(request({...input,received_at:"invalid"}))).status,400);
 assert.equal(calls,0);
 const failure=await handler(request(input));assert.equal(failure.status,502);assert.equal((await failure.text()).includes("synthetic private detail"),false);
});
test("pre-obligation completeness lists November gap, primary payments and K* possibilities",async()=>{
 const [doc]=await prepareSourceDocuments(input);
 const tx=(id,description)=>({id,description,bank_account_id:"hb",transaction_date:"2026-11-21",direction:"expense",amount_ore:12345});
 const {report,reviews}=buildDocumentCompleteness([{...doc,id:"doc"}],[tx("primary","Klarna*Synthetic"),tx("possible","K*Synthetic")],[{id:"hb",connection_id:"h"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}],"2026-12-01",{from:"2026-11"});
 assert.deepEqual(klarnaSeInvoicePeriodContaining("2026-11-14"),{period_start:"2026-10-15",period_end:"2026-11-14"});
 assert.deepEqual(report.expected_invoice_periods,[{period_start:"2026-10-15",period_end:"2026-11-14",status:"missing"}]);
 assert.deepEqual(report.ingested_message_ids,[input.message_id]);
 assert.deepEqual(report.unexplained_bank_payments.map(x=>x.id),["primary"]);
 assert.deepEqual(report.possible_klarna_settlements.map(x=>x.id),["possible"]);
 assert.equal(JSON.stringify(report).includes(input.body_text),false);
 assert.equal(reviews.find(r=>r.type==="klarna_possible_settlement").blocking,false);
});
