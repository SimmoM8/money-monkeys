import { describe, expect, it, vi } from "vitest";
import { createDataAccess, dataTable, parseFilter, validateRead, validateWrite, summarize, dateFilters, type DataRow } from "./data-access";
import type { MoneyMonkeysClient } from "./supabase";
const id="00000000-0000-4000-8000-000000000001";
describe("allowlisted data access",()=>{
 it("rejects server credentials, private state and embedded SQL-like projections",()=>{
   expect(()=>dataTable("bank_auth_states")).toThrow();
   expect(()=>dataTable("auth.users")).toThrow();
   expect(()=>validateRead("bank_connections",{select:["session_id"]})).toThrow();
   expect(()=>validateRead("transactions",{select:["*"]})).toThrow();
   expect(()=>validateRead("transactions",{select:["categories(*)"]})).toThrow();
   expect(()=>parseFilter("transactions","user_id=or:foo")).toThrow();
   expect(()=>parseFilter("transactions","metadata->>x=eq:y")).toThrow();
 });
 it("validates filters, ordering and date ranges",()=>{
   expect(parseFilter("transactions","amount_ore=gte:123")).toEqual({field:"amount_ore",op:"gte",value:"123"});
   expect(dateFilters("2026-01-01","2026-01-31")).toHaveLength(2);
   expect(()=>dateFilters("2026-02-01","2026-01-01")).toThrow();
   expect(()=>validateRead("transactions",{limit:1001})).toThrow();
   expect(()=>validateRead("transactions",{order:{field:"fake",ascending:true}})).toThrow();
 });
 it("allows only planning writes and metadata updates, not identity or amount mutation",()=>{
   expect(validateWrite("plans",{title:"Synthetic",period:"2026-02",payload:{scenario:1}},false)).toMatchObject({title:"Synthetic"});
   expect(validateWrite("transactions",{metadata:{context:"Synthetic"}},true)).toEqual({metadata:{context:"Synthetic"}});
   expect(()=>validateWrite("transactions",{amount_ore:1},true)).toThrow();
   expect(()=>validateWrite("transactions",{metadata:{}},false)).toThrow();
   expect(()=>validateWrite("plans",{user_id:id},false)).toThrow();
   expect(()=>validateWrite("plans",{version:100},true)).toThrow();
   expect(()=>validateWrite("budgets",{amount_ore:1.5},false)).toThrow();
   expect(()=>validateWrite("notes",{author:"system"},false)).toThrow();
 });
 it("applies explicit owner constraint even with a caller-provided owner filter",async()=>{
   const query={select:vi.fn(),eq:vi.fn(),filter:vi.fn(),order:vi.fn(),range:vi.fn().mockResolvedValue({data:[{id}],error:null})};
   query.select.mockReturnValue(query);query.eq.mockReturnValue(query);query.filter.mockReturnValue(query);query.order.mockReturnValue(query);
   const client={from:vi.fn().mockReturnValue(query)} as unknown as MoneyMonkeysClient;
   const access=createDataAccess(client,id);
   expect(await access.read("transactions",{where:[{field:"user_id",op:"eq",value:"another"}],select:["id"],limit:1})).toEqual([{id}]);
   expect(query.eq).toHaveBeenCalledWith("user_id",id);
   expect(query.filter).toHaveBeenCalledWith("user_id","eq","another");
   expect(query.range).toHaveBeenCalledWith(0,0);
 });
});
describe("summary",()=>{
 const transactions:DataRow[]=[{id:"1",category:"food",counterparty:"Synthetic",transaction_date:"2026-02-01",direction:"expense",amount_ore:123},
 {id:"2",category:"salary",counterparty:"Synthetic employer",transaction_date:"2026-02-28",direction:"income",amount_ore:500}];
 it("aggregates exact income expenses and net by month",()=>expect(summarize(transactions,"month")).toEqual([{key:"2026-02",incomeOre:500,expenseOre:123,netOre:377,count:2}]));
 it("supports multiple tags per row and an untagged group",()=>{
   const tags=[{id:"a",name:"Food"},{id:"b",name:"Shared"}];
   const links=[{entity_type:"transactions",entity_id:"1",tag_id:"a"},{entity_type:"transactions",entity_id:"1",tag_id:"b"},{entity_type:"bills",entity_id:"2",tag_id:"a"}];
   expect(summarize(transactions,"tag",tags,links)).toEqual([{key:"Food",incomeOre:0,expenseOre:123,netOre:-123,count:1},{key:"Shared",incomeOre:0,expenseOre:123,netOre:-123,count:1},{key:"Untagged",incomeOre:500,expenseOre:0,netOre:500,count:1}]);
 });
});
