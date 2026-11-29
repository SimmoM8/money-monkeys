import { describe, expect, it } from "vitest";
import { parseV2 } from "./v2";
import { renderResult } from "./output";
const id="00000000-0000-4000-8000-000000000001";
describe("v2 commands",()=>{
 it("parses generic reads with repeated filters and bounded projections",()=>{
   expect(parseV2(["query","transactions","--where","direction=eq:expense","--where","amount_ore=gte:100","--select","id,amount_ore","--order","amount_ore:desc","--limit","20","--json"])).toEqual({kind:"query",table:"transactions",spec:{where:[{field:"direction",op:"eq",value:"expense"},{field:"amount_ore",op:"gte",value:"100"}],select:["id","amount_ore"],order:{field:"amount_ore",ascending:false},limit:20}});
 });
 it("rejects secret fields and arbitrary tables",()=>{
   expect(()=>parseV2(["query","bank_connections","--select","session_id"])).toThrow();
   expect(()=>parseV2(["query","bank_auth_states"])).toThrow();
   expect(()=>parseV2(["query","transactions","--where","id=in:(1,2)"])).toThrow();
 });
 it("parses export summary and planning writes",()=>{
   expect(parseV2(["export","--from","2026-01-01","--json"])).toEqual({kind:"export",from:"2026-01-01"});
   expect(parseV2(["summary","--by","tag"])).toEqual({kind:"summary",by:"tag"});
   expect(parseV2(["create","notes","--data",'{"body":"Synthetic","author":"grok"}'])).toEqual({kind:"create",table:"notes",payload:{body:"Synthetic",author:"grok"}});
   expect(parseV2(["update","plans",id,"--data",'{"body":"Revision"}'])).toMatchObject({kind:"update",id});
   expect(()=>parseV2(["remove","transactions",id])).toThrow();
   expect(()=>parseV2(["update","transactions",id,"--data",'{"amount_ore":1}'])).toThrow();
 });
 it("parses bank, review, rule and suggestion operations",()=>{
   expect(parseV2(["bank","status"])).toEqual({kind:"bank-status"});
   expect(parseV2(["bank","sync"])).toEqual({kind:"bank-sync"});
   expect(parseV2(["review","set",id,"--category","Shopping","--rule"])).toMatchObject({kind:"review-set",id,category:"Shopping",rule:true});
   expect(parseV2(["rules","add","--pattern","Synthetic","--category","Shopping","--priority","2"])).toMatchObject({kind:"rules-add",priority:2});
   expect(parseV2(["suggestions","accept","synthetic-id"])).toEqual({kind:"suggestions-accept",id:"synthetic-id"});
 });
 it("preserves the stable JSON result envelope",()=>{
   expect(JSON.parse(renderResult({kind:"extended",data:{command:"query",result:{table:"tags",rows:[]}}},true))).toEqual({ok:true,command:"query",data:{table:"tags",rows:[]}});
 });
});
