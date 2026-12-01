import { describe, expect, it } from "vitest";
import { bankAmountOre, mapBankTransaction, matchBankRule, deduplicateBankRows, recurringSuggestions, type BankTransaction, type RecurringInput } from "./bank";

const tx:BankTransaction={entry_reference:"entry-1",transaction_id:"session-specific",transaction_amount:{currency:"SEK",amount:"12.34"},
 credit_debit_indicator:"DBIT",status:"BOOK",booking_date:"2026-02-28",creditor:{name:"Synthetic Merchant"},remittance_information:["Synthetic invoice"]};
const cats=[{id:"cat-1",key:"shopping"},{id:"cat-2",key:"other"}];
const rules=[{id:"rule-b",match_pattern:"merchant",category_id:"cat-2",priority:1},{id:"rule-a",match_pattern:"SYNTHETIC",category_id:"cat-1",priority:5}];
describe("bank normalization",()=>{
 it.each([["12.34",1234],["-12.34",-1234],["0",0],["90071992547409.91",Number.MAX_SAFE_INTEGER]])("parses %s exactly",(input,expected)=>expect(bankAmountOre(input)).toBe(expected));
 it.each(["1.001","1e3","NaN","90071992547409.92"])("rejects unsupported amount %s",input=>expect(()=>bankAmountOre(input)).toThrow());
 it("maps debit to positive expense öre and applies highest priority literal rule",()=>{
   expect(mapBankTransaction(tx,"owner","account",rules,cats)).toMatchObject({user_id:"owner",bank_account_id:"account",external_id:"entry-1",amount_ore:1234,direction:"expense",category:"shopping",category_source:"rule",needs_review:false,counterparty:"Synthetic Merchant",booking_status:"BOOK"});
 });
 it("maps credit to income using debtor and flags unknown categories",()=>{
   expect(mapBankTransaction({...tx,credit_debit_indicator:"CRDT",debtor:{name:"Synthetic employer"}},"owner","account",[],cats)).toMatchObject({direction:"income",counterparty:"Synthetic employer",amount_ore:1234,category:"other",needs_review:true});
 });
 it("skips pending, missing stable entry references, non-SEK and zero amounts",()=>{
   const {entry_reference:_,...missing}=tx;
   for(const candidate of [missing,{...tx,status:"PDNG"},{...tx,transaction_amount:{currency:"EUR",amount:"12.34"}},{...tx,transaction_amount:{currency:"SEK",amount:"0"}}])expect(mapBankTransaction(candidate,"owner","account",[],cats)).toBeNull();
 });
 it("rejects invalid dates and directions",()=>{
   expect(()=>mapBankTransaction({...tx,booking_date:"2026-02-29"},"owner","account",[],cats)).toThrow();
   expect(()=>mapBankTransaction({...tx,credit_debit_indicator:"UNKNOWN"},"owner","account",[],cats)).toThrow();
 });
 it("maps a mixed batch to identical keys and explicit boolean flags",()=>{
   const batch=[
     mapBankTransaction({...tx,entry_reference:"klarna",creditor:{name:"KLARNA AB"},category:"Synthetic category"},"owner","account",[],cats,"Handelsbanken")!,
     mapBankTransaction({...tx,entry_reference:"ordinary"},"owner","account",rules,cats,"Handelsbanken")!,
     mapBankTransaction({...tx,entry_reference:"credit",credit_debit_indicator:"CRDT",debtor:{name:"Synthetic employer"}},"owner","account",[],cats,"Handelsbanken")!,
     mapBankTransaction({...tx,entry_reference:"cash",remittance_information:[]},"owner","klarna-cash",[],cats,"Klarna Bank",true)!,
   ];
   expect(batch.map(row=>row.reconciliation_pending)).toEqual([true,false,false,false]);
   expect(batch.map(row=>Object.keys(row).sort())).toEqual(batch.map(()=>Object.keys(batch[0]!).sort()));
   expect(batch.every(row=>Object.values(row).every(value=>value!==undefined))).toBe(true);
   expect(batch[1]!.metadata).toEqual({});
   expect(batch[0]!.metadata).toEqual({bank_original_category:"Synthetic category"});
 });
 it("deduplicates within account and owner but not across accounts",()=>{
   const a=mapBankTransaction(tx,"owner","account",[],cats)!;
   expect(deduplicateBankRows([a,a,{...a,bank_account_id:"other"},{...a,user_id:"different"}])).toHaveLength(3);
 });
 it("does not interpret match patterns as regular expressions",()=>{
   expect(matchBankRule("merchant",[{id:"r",match_pattern:".*",category_id:"cat-1",priority:1}])).toBeUndefined();
   expect(matchBankRule(" SYNTHETIC   merchant ",rules)?.id).toBe("rule-a");
 });
});
const row=(id:string,date:string,amount=1000,direction:"income"|"expense"="expense"):RecurringInput=>({id,transaction_date:date,amount_ore:amount,direction,category:"other",counterparty:"Synthetic Merchant",bank_account_id:"account"});
describe("recurring suggestions",()=>{
 it("detects monthly cadence, approximates amount and clamps next renewal",()=>{
   const rows=[row("a","2026-01-31"),row("b","2026-02-28",1010),row("c","2026-03-31")];
   const idea=recurringSuggestions(rows,"2026-04-01")[0]!;
   expect(idea).toMatchObject({kind:"subscription",cycle:"monthly",amountOre:1000,nextDate:"2026-04-30",day:31,evidence:["a","b","c"]});
   expect(recurringSuggestions([row("z","2025-12-31"),...rows])[0]?.id).toBe(idea.id);
 });
 it("detects yearly expenses but not yearly income in the monthly income model",()=>{
   expect(recurringSuggestions([row("a","2025-02-28"),row("b","2026-02-28")])[0]).toMatchObject({cycle:"yearly",nextDate:"2027-02-28"});
   expect(recurringSuggestions([row("a","2025-02-28",1000,"income"),row("b","2026-02-28",1000,"income")])).toEqual([]);
 });
 it("suggests monthly income and rejects stale, irregular and non-bank inputs",()=>{
   const income=[row("a","2026-01-25",5000,"income"),row("b","2026-02-25",5000,"income"),row("c","2026-03-25",5000,"income")];
   expect(recurringSuggestions(income)[0]?.kind).toBe("income");
   expect(recurringSuggestions(income,"2026-06-01")).toEqual([]);
   expect(recurringSuggestions([row("a","2026-01-01"),row("b","2026-01-02"),row("c","2026-02-01")])).toEqual([]);
   expect(recurringSuggestions(income.map(r=>({...r,bank_account_id:null})))).toEqual([]);
 });
});
