import { describe,expect,it } from "vitest";
import { parseV2 } from "./v2";
const a="00000000-0000-4000-8000-000000000001",b="00000000-0000-4000-8000-000000000002",c="00000000-0000-4000-8000-000000000003";
describe("reconciliation CLI",()=>{
 it("parses run and report including dry run and explicit month",()=>{
   expect(parseV2(["reconcile","run","--dry-run","--json"])).toEqual({kind:"reconcile-run",dryRun:true});
   expect(parseV2(["reconcile","report","--month","2026-02"])).toEqual({kind:"reconcile-report",month:"2026-02"});
   expect(()=>parseV2(["reconcile","report","--month","2026-13"])).toThrow();
 });
 it("parses queue details and reasoned decisions",()=>{
   expect(parseV2(["review","show",a])).toEqual({kind:"review-show",id:a});
   expect(parseV2(["review","resolve",a,"--action","confirm","--role","debt_repayment","--liability-account",b,"--note","Verified statement"])).toEqual({kind:"review-resolve",id:a,action:"confirm",note:"Verified statement",draft:{role:"debt_repayment",liability_account_id:b}});
   expect(()=>parseV2(["review","resolve",a,"--action","reject"])).toThrow();
   expect(()=>parseV2(["review","resolve",a,"--action","confirm","--role","ignored_duplicate","--note","Test"])).toThrow();
 });
 it("validates grouped links and reversals without destructive transaction deletes",()=>{
   expect(parseV2(["links","create","--kind","klarna_invoice_payment","--source",a,"--target",b+","+c,"--note","Verified"])).toMatchObject({kind:"links-create",draft:{kind:"klarna_invoice_payment",source_ids:[a],target_ids:[b,c]}});
   expect(parseV2(["links","delete",a,"--note","Incorrect link"])).toEqual({kind:"links-delete",id:a,note:"Incorrect link"});
   expect(()=>parseV2(["links","create","--kind","duplicate","--source",a,"--target",a,"--note","Test"])).toThrow();
 });
 it("allows explicit relinking and rejects unsupported options",()=>{
   expect(parseV2(["review","resolve",a,"--action","relink","--kind","duplicate","--source",b,"--target",c,"--note","Verified"])).toMatchObject({kind:"review-resolve",action:"relink",draft:{source_ids:[b],target_ids:[c]}});
   expect(()=>parseV2(["review","resolve",a,"--action","reject","--role","spend","--note","Test"])).toThrow();
 });
});
