import { describe,expect,it } from "vitest";
import { filterTransactions, prioritiseReviews } from "./workspace-view";
import type { ReconciliationTransaction } from "./reconciliation";
const base:ReconciliationTransaction={id:"a",user_id:"synthetic",amount_ore:100,direction:"expense",transaction_date:"2026-02-01",description:"Synthetic Café",category:"food"};
describe("workspace view logic",()=>{
 it("filters case-insensitively by text and effective role without removing raw evidence",()=>{
   const rows=[base,{...base,id:"b",accounting_role:"ignored_duplicate" as const},{...base,id:"c",reconciliation_pending:true}];
   expect(filterTransactions(rows,"CAFÉ","all")).toHaveLength(3);
   expect(filterTransactions(rows," food ","spend")).toEqual([base]);
   expect(filterTransactions(rows,"","ignored_duplicate").map(r=>r.id)).toEqual(["b"]);
   expect(filterTransactions(rows,"","unresolved").map(r=>r.id)).toEqual(["c"]);
   expect(rows).toHaveLength(3);
 });
 it("shows blocking open reviews first, then oldest suggestions; leaves history untouched",()=>{
   const rows=[{id:"a",status:"open",blocking:false,created_at:"2026-01-01"},{id:"b",status:"resolved",blocking:true,created_at:"2026-01-01"},{id:"c",status:"open",blocking:true,created_at:"2026-02-01"},{id:"d",status:"open",blocking:true,created_at:"2026-01-02"}];
   expect(prioritiseReviews(rows).map(r=>r.id)).toEqual(["d","c","a"]);
   expect(rows.map(r=>r.id)).toEqual(["a","b","c","d"]);
 });
});
