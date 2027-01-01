import { describe, expect, it, vi } from "vitest";
import { parseV2, executeV2 } from "./v2";
import type { MoneyMonkeysClient } from "@money-monkeys/core";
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

describe("source document commands",()=>{
 it("parses import from private file or JSON, never both",()=>{
   expect(parseV2(["documents","import","--file","/tmp/synthetic.json","--json"])).toEqual({kind:"documents-import",file:"/tmp/synthetic.json"});
   expect(parseV2(["documents","import","--data",'[{"message_id":"synthetic"}]'])).toEqual({kind:"documents-import",payload:[{message_id:"synthetic"}]});
   for(const args of [[],["--file","a","--data","{}"],["--file","a","--file","b"],["--data","invalid"]])expect(()=>parseV2(["documents","import",...args])).toThrow();
 });
 it("parses list and show, requiring an explicit body switch",()=>{
   expect(parseV2(["documents","list","--from","2026-08-01","--to","2026-11-30","--uninterpreted"])).toEqual({kind:"documents-list",from:"2026-08-01",to:"2026-11-30",uninterpreted:true});
   expect(parseV2(["documents","show","<synthetic@example.invalid>"])).toEqual({kind:"documents-show",messageId:"<synthetic@example.invalid>",body:false});
   expect(parseV2(["documents","show","synthetic","--body"])).toMatchObject({body:true});
   expect(()=>parseV2(["documents","list","--body"])).toThrow();
   expect(()=>parseV2(["documents","show"])).toThrow();
 });
 it("validates monthly and calendar-date ranges separately",()=>{
   expect(parseV2(["documents","completeness","--from","2026-08","--to","2026-12"])).toEqual({kind:"documents-completeness",from:"2026-08",to:"2026-12"});
   expect(parseV2(["documents","confirm-no-invoice","--period-start","2026-10-15","--period-end","2026-11-14","--rationale","Checked the app"])).toEqual({kind:"documents-confirm-no-invoice",periodStart:"2026-10-15",periodEnd:"2026-11-14",rationale:"Checked the app"});
   expect(parseV2(["income","override","--id",id,"--month","2027-01","--amount","3910","--rationale","Hours unknown"])).toMatchObject({kind:"income-override",id,month:"2027-01",amountOre:391000,rationale:"Hours unknown"});
   expect(parseV2(["income","overrides"])).toEqual({kind:"income-overrides"});
   for(const args of [["list","--from","2026-02-29"],["list","--from","2026-08"],["list","--from","2026-12-01","--to","2026-11-01"],["completeness","--from","2026-13"],["completeness","--from","2026-12-01"],["completeness","--from","2026-12","--to","2026-11"],["completeness","--uninterpreted"]])expect(()=>parseV2(["documents",...args])).toThrow();
 });
 it("does not allow source bodies through generic query or export surfaces",()=>{
   expect(()=>parseV2(["query","source_documents"])).toThrow();
   expect(()=>parseV2(["update","source_documents",id,"--data","{}"])).toThrow();
 });
});

describe("structured obligation commands",()=>{
 const input={kind:"ignore",status:"ignored",total_ore:0,ignore_reason:"Synthetic non-payable",sources:[{message_id:"synthetic",role:"primary"}],lines:[],settlements:[]};
 it("requires a note and exactly one input source",()=>{
   expect(parseV2(["obligations","upsert","--file","/tmp/synthetic.json","--note","Verified","--json"])).toEqual({kind:"obligations-upsert",file:"/tmp/synthetic.json",note:"Verified"});
   expect(parseV2(["obligations","upsert","--data",JSON.stringify(input),"--note","Checked"])).toEqual({kind:"obligations-upsert",payload:input,note:"Checked"});
   for(const args of [[],["--file","a"],["--note","x"],["--file","a","--data","{}","--note","x"],["--file","a","--note"," "],["--data","[]","--note","x"]])expect(()=>parseV2(["obligations","upsert",...args])).toThrow();
 });
 it("validates inline amounts and dates and list/show options",()=>{
   expect(()=>parseV2(["obligations","upsert","--data",JSON.stringify({...input,total_ore:1.5}),"--note","x"])).toThrow("Amounts must be integer");
   expect(()=>parseV2(["obligations","upsert","--data",JSON.stringify({...input,charge_date:"2026-02-30"}),"--note","x"])).toThrow("Invalid invoice period");
   expect(parseV2(["obligations","list","--status","partial","--kind","klarna_payment_plan"])).toEqual({kind:"obligations-list",status:"partial",obligationKind:"klarna_payment_plan"});
   expect(parseV2(["obligations","show",id])).toEqual({kind:"obligations-show",id});
   expect(()=>parseV2(["obligations","list","--status","paid"])).toThrow();
   expect(()=>parseV2(["obligations","show","bad"])).toThrow();
 });
 it("permits generic obligation reads but never generic mutation or raw documents",()=>{
   for(const table of ["obligations","obligation_sources","obligation_lines","obligation_settlements","obligation_revisions"]){
     expect(parseV2(["query",table])).toMatchObject({kind:"query",table});
     expect(()=>parseV2(["create",table,"--data",'{"note":"synthetic"}'])).toThrow();
     expect(()=>parseV2(["update",table,id,"--data",'{"metadata":{}}'])).toThrow();
   }
   expect(()=>parseV2(["query","source_documents"])).toThrow();
   expect(()=>parseV2(["review","resolve",id,"--action","confirm","--role","settlement","--note","x"])).toThrow();
 });
});

describe("structured spend summary and export",()=>{
 it("returns line expenses once while preserving raw settlement evidence",async()=>{
   const snapshot={transactions:[{id:"tx",user_id:"owner",description:"Synthetic payment",amount_ore:50000,direction:"expense",category:"other",transaction_date:"2026-11-20",accounting_role:"settlement",accounting_role_source:"grok"}],
     lines:[{id:"line",obligation_id:"invoice",merchant:"Synthetic shop",amount_ore:50000,spend_date:"2026-10-12"}],
     obligations:[{id:"invoice"}],obligation_sources:[{source_document_id:"doc",obligation_id:"invoice"}],obligation_lines:[{id:"line",amount_ore:50000}],obligation_settlements:[{transaction_id:"tx",amount_ore:50000}]};
   const query={select:vi.fn(),eq:vi.fn(),order:vi.fn(),range:vi.fn().mockResolvedValue({data:[],error:null})};
   query.select.mockReturnValue(query);query.eq.mockReturnValue(query);query.order.mockReturnValue(query);
   const from=vi.fn().mockReturnValue(query),rpc=vi.fn().mockResolvedValue({data:snapshot,error:null});
   const client={rpc,from} as unknown as MoneyMonkeysClient;
   const summary=await executeV2({kind:"summary",by:"month"},client,"owner","2026-12-01");
   expect(summary).toMatchObject({rows:[{key:"2026-10",expenseOre:50000}],accounting:{expenseOre:50000,settlementsOre:50000}});
   const exported=await executeV2({kind:"export",from:"2026-11-01",to:"2026-11-30"},client,"owner","2026-12-01");
   expect(exported).toMatchObject({transactions:snapshot.transactions,obligation_lines:snapshot.obligation_lines,obligation_spend:[],accounting:{expenseOre:0,settlementsOre:50000}});
   expect(exported).not.toHaveProperty("source_documents");
   expect(from.mock.calls.some(call=>call[0]==="source_documents")).toBe(false);
 });
});

describe("replacement CLI flags",()=>{
 it("requires explicit replacement flags and a positive revision",()=>{
   const args=["obligations","upsert","--file","/tmp/synthetic.json","--note","Corrected"];
   expect(parseV2([...args,"--replace","--expected-revision","2"])).toMatchObject({replace:true,expectedRevision:2});
   for(const flags of [["--replace"],["--expected-revision","2"],["--replace","--expected-revision","0"],["--replace","--expected-revision","2.5"]])expect(()=>parseV2([...args,...flags])).toThrow();
 });
});

describe("accountant judgement commands",()=>{
 it("routes explicit bulk commands without intercepting legacy catalog commands",()=>{
   expect(parseV2(["assumptions","list","--history","--json"])).toEqual({kind:"assumptions-list",history:true});
   expect(parseV2(["assumptions","upsert","--data",'{"name":"Synthetic"}'])).toMatchObject({kind:"assumptions-upsert",payload:{name:"Synthetic"}});
   for(const [command,entity] of [["categorise","transactions"],["categories","categories"],["bills","bills"],["subscriptions","subscriptions"]]){
     expect(parseV2([command!,"bulk","--file","/tmp/synthetic.json","--json"])).toEqual({kind:"accountant-bulk",entity,file:"/tmp/synthetic.json"});
   }
   expect(parseV2(["bills","list"])).toBeNull();
   expect(parseV2(["subscriptions","add"])).toBeNull();
   expect(()=>parseV2(["assumptions","upsert","--file","a","--data","{}"])).toThrow();
   for(const table of ["forecast_assumptions","accountant_changes"]){
     expect(parseV2(["query",table])).toMatchObject({kind:"query",table});
     expect(()=>parseV2(["create",table,"--data",'{"rationale":"synthetic"}'])).toThrow();
   }
 });
 it("sends a single atomic RPC batch and exposes only safe errors",async()=>{
   const rpc=vi.fn().mockResolvedValue({data:[{id}],error:null});
   const client={rpc} as unknown as MoneyMonkeysClient;
   const payload=[{id,expected_updated_at:"2026-08-20T09:00:00Z",rationale:"Synthetic evidence",data:{category:"other"}}];
   expect(await executeV2({kind:"accountant-bulk",entity:"transactions",payload},client,"owner","2026-08-20")).toEqual({rows:[{id}]});
   expect(rpc).toHaveBeenCalledWith("apply_accountant_changes",{p_entity:"transactions",p_rows:payload});
   expect(await executeV2({kind:"assumptions-upsert",payload:{assumption_id:id}},client,"owner","2026-08-20")).toEqual({rows:[{id}]});
   expect(rpc).toHaveBeenCalledWith("upsert_forecast_assumptions",{p_rows:[{assumption_id:id}]});
   rpc.mockResolvedValue({data:null,error:{message:"Accountant revision changed. Reload and retry."}});
   await expect(executeV2({kind:"accountant-bulk",entity:"transactions",payload},client,"owner","2026-08-20")).rejects.toThrow("Accountant revision changed.");
   rpc.mockResolvedValue({data:null,error:{message:"private database detail"}});
   await expect(executeV2({kind:"accountant-bulk",entity:"transactions",payload},client,"owner","2026-08-20")).rejects.toThrow("Accountant write failed.");
 });
});

describe("accurate spend commands",()=>{
 it("requires explicit bulk input for transfer and spend decisions",()=>{
   expect(parseV2(["transfers","suggest","--json"])).toEqual({kind:"transfers-suggest"});
   expect(parseV2(["transfers","confirm","--bulk","--file","/tmp/synthetic.json"])).toEqual({kind:"transfers-confirm",file:"/tmp/synthetic.json"});
   expect(parseV2(["transfers","reject","--bulk","--data","[]"])).toEqual({kind:"transfers-reject",payload:[]});
   expect(parseV2(["spend","classify","--bulk","--data","{}"])).toEqual({kind:"spend-classify",payload:{}});
   expect(()=>parseV2(["transfers","confirm","--file","/tmp/synthetic.json"])).toThrow();
   expect(()=>parseV2(["spend","classify","--bulk","--data","{}","--file","a"])).toThrow();
 });
 it("passes one atomic batch to the owner RPC and hides raw failures",async()=>{
   const rpc=vi.fn().mockResolvedValue({data:[{id}],error:null}),client={rpc} as unknown as MoneyMonkeysClient;
   const pair={source_id:id,target_id:"00000000-0000-4000-8000-000000000002",rationale:"Synthetic evidence"};
   await executeV2({kind:"transfers-confirm",payload:[pair]},client,"owner","2026-12-01");
   expect(rpc).toHaveBeenLastCalledWith("decide_transfers",{p_action:"confirm",p_rows:[pair]});
   await executeV2({kind:"transfers-reject",payload:pair},client,"owner","2026-12-01");
   expect(rpc).toHaveBeenLastCalledWith("decide_transfers",{p_action:"reject",p_rows:[pair]});
   const judgement={transaction_id:id,expected_revision:0,classification:"loan_principal",excluded_ore:1234,rationale:"Synthetic breakdown"};
   await executeV2({kind:"spend-classify",payload:judgement},client,"owner","2026-12-01");
   expect(rpc).toHaveBeenLastCalledWith("upsert_spend_judgements",{p_rows:[judgement]});
   rpc.mockResolvedValue({data:null,error:{message:"private database detail"}});
   await expect(executeV2({kind:"transfers-confirm",payload:pair},client,"owner","2026-12-01")).rejects.toThrow("Spend decision failed.");
 });
});

describe("debt commands",()=>{
 const tx="00000000-0000-4000-8000-000000000002";
 it("validates settlement and bulk options",()=>{
  expect(parseV2(["debts","list","--status","in_plan"])).toEqual({kind:"debts-list",status:"in_plan"});
  expect(parseV2(["debts","show","--id",id])).toEqual({kind:"debts-show",id});
  expect(parseV2(["debts","settle","--id",id,"--transaction",tx,"--kind","partial","--principal","10","--fees","0","--interest","0","--note","Example"])).toMatchObject({applied:{principal_ore:1000,fees_ore:0,interest_ore:0}});
  for(const args of [["debts","show","--id","invalid"],["debts","upsert","--bulk","--file","x","--data","[]"],["debts","list","--bad","x"],["bills","settle","--id",id,"--transaction",tx]])expect(()=>parseV2(args)).toThrow();
 });
 it("sends a single owner-bound settlement RPC and surfaces explicit errors",async()=>{
  const rpc=vi.fn().mockResolvedValue({data:{idempotent:false},error:null});
  const client={rpc} as unknown as MoneyMonkeysClient;
  const command=parseV2(["bills","settle","--id",id,"--transaction",tx,"--note","Reviewed synthetic payment"])!;
  await executeV2(command,client,id,"2026-01-01");
  expect(rpc).toHaveBeenCalledWith("settle_bill_with_transaction",{p_bill_id:id,p_transaction_id:tx,p_rationale:"Reviewed synthetic payment"});
  rpc.mockResolvedValueOnce({data:null,error:{message:"Invalid bill settlement: expected an owned one-off bill."}});
  await expect(executeV2(command,client,id,"2026-01-01")).rejects.toThrow("Invalid bill settlement:");
 });
});

describe("debt batch and pipe regressions",()=>{
 it("passes the exact batch and split to the owned RPC",async()=>{
   const rpc=vi.fn().mockResolvedValue({data:{idempotent:false},error:null});
   const client={rpc} as unknown as MoneyMonkeysClient;
   const rows=[{id,expected_updated_at:null,rationale:"Synthetic evidence",data:{creditor:"Example claim",original_amount_ore:10000,remaining_balance_ore:12000},items:[]}];
   await executeV2(parseV2(["debts","upsert","--bulk","--data",JSON.stringify(rows)])!,client,id,"2026-01-01");
   expect(rpc).toHaveBeenLastCalledWith("apply_debt_changes",{p_rows:rows});
   await executeV2(parseV2(["debts","settle","--id",id,"--transaction","00000000-0000-4000-8000-000000000002","--kind","partial","--principal","10","--fees","0","--interest","0","--note","Example evidence"])!,client,id,"2026-01-01");
   expect(rpc).toHaveBeenLastCalledWith("settle_debt_with_transaction",{p_debt_id:id,p_transaction_id:"00000000-0000-4000-8000-000000000002",p_kind:"partial",p_rationale:"Example evidence",p_applied:{principal_ore:1000,fees_ore:0,interest_ore:0}});
 });
 it("handles a closed pipe quietly and does not suppress other errors",async()=>{
   const {EventEmitter}=await import("node:events");
   const {installPipeHandler}=await import("./output");
   const stream=new EventEmitter() as unknown as NodeJS.WriteStream;
   const exit=vi.fn();installPipeHandler(stream,exit);installPipeHandler(stream,exit);
   stream.emit("error",Object.assign(new Error("closed"),{code:"EPIPE"}));
   expect(exit).toHaveBeenCalledExactlyOnceWith(0);
   expect(()=>stream.emit("error",Object.assign(new Error("failed"),{code:"EIO"}))).toThrow("failed");
 });
});

describe("v2.13 forecast-plan and forecast-snapshot CLI commands", () => {
  it("parses forecast-plan list, set, and delete commands", () => {
    expect(parseV2(["forecast-plan", "list", "--json"])).toEqual({ kind: "forecast-plan-list" });
    expect(parseV2(["forecast-plan", "set", "--month", "2027-01", "--in", "32057", "--out", "21000", "--note", "CSN + wages", "--rationale", "Jan baseline"])).toEqual({
      kind: "forecast-plan-set",
      month: "2027-01",
      inOre: 3205700,
      outOre: 2100000,
      note: "CSN + wages",
      rationale: "Jan baseline",
    });
    expect(parseV2(["forecast-plan", "delete", "--month", "2027-01", "--rationale", "Removed"])).toEqual({
      kind: "forecast-plan-delete",
      month: "2027-01",
      rationale: "Removed",
    });
    expect(() => parseV2(["forecast-plan", "set", "--month", "2027-13", "--in", "100", "--out", "50", "--rationale", "Bad month"])).toThrow();
  });

  it("parses forecast-snapshot list, lock (explicit & --from-plan), delete, and compare commands", () => {
    expect(parseV2(["forecast-snapshot", "list"])).toEqual({ kind: "forecast-snapshot-list" });
    expect(parseV2(["forecast-snapshot", "lock", "--month", "2026-11", "--in", "24000", "--out", "21500", "--start-balance", "3000", "--end-balance", "5500", "--rationale", "Lock Nov"])).toEqual({
      kind: "forecast-snapshot-lock",
      month: "2026-11",
      fromPlan: false,
      inOre: 2400000,
      outOre: 2150000,
      startBalanceOre: 300000,
      endBalanceOre: 550000,
      rationale: "Lock Nov",
    });
    expect(parseV2(["forecast-snapshot", "lock", "--month", "2026-12", "--from-plan", "--rationale", "Lock from plan"])).toEqual({
      kind: "forecast-snapshot-lock",
      month: "2026-12",
      fromPlan: true,
      rationale: "Lock from plan",
    });
    expect(() => parseV2(["forecast-snapshot", "lock", "--month", "2026-12", "--from-plan", "--in", "100", "--out", "50", "--rationale", "Conflict"])).toThrow();
    expect(parseV2(["forecast-snapshot", "delete", "--month", "2026-11", "--rationale", "Cleanup"])).toEqual({
      kind: "forecast-snapshot-delete",
      month: "2026-11",
      rationale: "Cleanup",
    });
    expect(parseV2(["forecast-snapshot", "compare", "--months", "6", "--json"])).toEqual({
      kind: "forecast-snapshot-compare",
      months: 6,
    });
  });
});

describe("v2.14 savings and budget CLI commands", () => {
  it("parses savings list, add, promote, reorder, and delete commands", () => {
    expect(parseV2(["savings", "list"])).toEqual({ kind: "savings-list" });
    expect(parseV2(["savings", "add", "--name", "Emergency buffer", "--target", "15000", "--saved", "3000", "--kind", "goal", "--priority", "1"])).toEqual({
      kind: "savings-add",
      name: "Emergency buffer",
      kindVal: "goal",
      targetOre: 1500000,
      savedOre: 300000,
      priority: 1,
    });
    expect(parseV2(["savings", "promote", "--id", id, "--kind", "mission"])).toEqual({
      kind: "savings-promote",
      id,
      kindVal: "mission",
    });
    expect(parseV2(["savings", "reorder", "--ids", id])).toEqual({ kind: "savings-reorder", ids: [id] });
    expect(parseV2(["savings", "delete", "--id", id])).toEqual({ kind: "savings-delete", id });
  });

  it("parses budget list, show, set, delete, category-set, and category-delete commands", () => {
    expect(parseV2(["budget", "list"])).toEqual({ kind: "budget-list" });
    expect(parseV2(["budget", "show", "--month", "2027-01"])).toEqual({ kind: "budget-show", month: "2027-01" });
    expect(parseV2(["budget", "set", "--month", "2027-01", "--income", "28000", "--fixed", "9000", "--debt", "4000", "--savings", "5000", "--everyday", "10000", "--rationale", "Jan baseline"])).toEqual({
      kind: "budget-set",
      month: "2027-01",
      incomeOre: 2800000,
      rentOre: 0,
      fixedOre: 900000,
      debtOre: 400000,
      familyOre: 0,
      savingsOre: 500000,
      everydayOre: 1000000,
      rationale: "Jan baseline",
    });
    expect(parseV2(["budget", "category-set", "--month", "2027-01", "--category", "groceries", "--target", "3500", "--rationale", "Food"])).toEqual({
      kind: "budget-category-set",
      month: "2027-01",
      categoryKey: "groceries",
      targetOre: 350000,
      rationale: "Food",
    });
    expect(parseV2(["budget", "category-delete", "--month", "2027-01", "--category", "groceries", "--rationale", "Dropped"])).toEqual({
      kind: "budget-category-delete",
      month: "2027-01",
      categoryKey: "groceries",
      rationale: "Dropped",
    });
  });

  it("executes savings and budget RPCs cleanly", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { id, ok: true }, error: null });
    const client = { rpc } as unknown as MoneyMonkeysClient;
    await executeV2(parseV2(["savings", "add", "--name", "Buffer", "--target", "10000"])!, client, id, "2026-12-25");
    expect(rpc).toHaveBeenLastCalledWith("upsert_savings_goal", expect.objectContaining({ p_row: expect.objectContaining({ name: "Buffer", target_ore: 1000000, created_by: "grok" }) }));
    await executeV2(parseV2(["budget", "set", "--month", "2027-01", "--income", "28000", "--fixed", "9000", "--debt", "4000", "--savings", "5000", "--everyday", "10000", "--rationale", "Jan baseline"])!, client, id, "2026-12-25");
    expect(rpc).toHaveBeenLastCalledWith("upsert_monthly_budget", expect.objectContaining({ p_row: expect.objectContaining({ year_month: "2027-01", income_ore: 2800000, created_by: "grok" }) }));
  });
});

describe("v2.15 zero-kr budget and unified savings/budget CLI flags", () => {
  it("allows 0 kr for savings, debt, fixed, rent and family in mm budget set", () => {
    expect(parseV2([
      "budget", "set", "--month", "2027-01",
      "--income", "28000", "--rent", "8619", "--fixed", "0",
      "--debt", "0", "--family", "1000", "--savings", "0", "--everyday", "8000",
      "--rationale", "Zero savings month",
    ])).toEqual({
      kind: "budget-set",
      month: "2027-01",
      incomeOre: 2800000,
      rentOre: 861900,
      fixedOre: 0,
      debtOre: 0,
      familyOre: 100000,
      savingsOre: 0,
      everydayOre: 800000,
      rationale: "Zero savings month",
    });
  });

  it("parses --wanted (month or week), --wanted-precision, --monthly-share, and --saved 0 in mm savings", () => {
    expect(parseV2([
      "savings", "add", "--name", "Buffer", "--target", "15000", "--saved", "0",
      "--wanted", "2027-W24", "--wanted-precision", "week", "--monthly-share", "2500",
    ])).toEqual({
      kind: "savings-add",
      name: "Buffer",
      kindVal: "goal",
      targetOre: 1500000,
      savedOre: 0,
      priority: 0,
      wantedDate: "2027-W24",
      wantedPrecision: "week",
      monthlyShareOre: 250000,
    });
  });
});
