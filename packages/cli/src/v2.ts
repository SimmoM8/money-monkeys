import type { Json } from "@money-monkeys/core";
import { readFile } from "node:fs/promises";
import { buildDebtLedger, buildExpectedVsActual, buildRolling12MonthBalance, planningBalance, parseCurrentBalance, workspaceJudgements, EMPTY_WORKSPACE_EXTRAS, createFinanceRepository, parseBalance, type DebtStatus, type ForecastMonthlyPlan, type ForecastMonthlySnapshot } from "@money-monkeys/core";
import { parseSek,parseNonNegativeSek, createObligationRepository, OBLIGATION_KINDS, OBLIGATION_STATUSES, validateObligationUpsert, type ObligationKind, type ObligationStatus, createDocumentRepository, requireMessageId, validateDocumentRange, DOCUMENT_INVALID, DATA_TABLES, dataTable, parseFilter, validateRead, validateWrite, jsonObject, dateFilters, summarize, requireId,
 suggestTransfers, createDataAccess, createBankRepository, createReconciliationRepository, transactionAccountingTotals, type LinkKind, type AccountingRole, type MoneyMonkeysClient, type DataTable, type ReadSpec, type SummaryBy, type DataRow } from "@money-monkeys/core";

export type V2Command =
 | {kind:"debts-list";status?:DebtStatus}
 | {kind:"debts-show";id:string}
 | {kind:"debts-upsert";file?:string;payload?:unknown}
 | {kind:"debts-link-invoices";id:string;file:string;note:string}
 | {kind:"debts-settle";id:string;transaction:string;paymentKind:"instalment"|"partial"|"final";note:string;applied?:{principal_ore:number;fees_ore:number;interest_ore:number}}
 | {kind:"bills-settle";id:string;transaction:string;note:string}
 | {kind:"transfers-suggest"}
 | {kind:"transfers-confirm"|"transfers-reject"|"spend-classify";file?:string;payload?:unknown}
 | {kind:"assumptions-list";history:boolean}
 | {kind:"assumptions-upsert"|"accountant-bulk";entity?:"transactions"|"categories"|"bills"|"subscriptions";file?:string;payload?:unknown}
 | {kind:"obligations-upsert";note:string;file?:string;payload?:unknown;replace?:boolean;expectedRevision?:number}
 | {kind:"obligations-list";status?:ObligationStatus;obligationKind?:ObligationKind}
 | {kind:"obligations-show";id:string}
 | {kind:"documents-import";file?:string;payload?:unknown}
 | {kind:"documents-list";from?:string;to?:string;uninterpreted:boolean}
 | {kind:"documents-show";messageId:string;body:boolean}
 | {kind:"documents-completeness";from?:string;to?:string}
 | {kind:"documents-confirm-no-invoice";periodStart:string;periodEnd:string;rationale:string;evidence?:string}
 | {kind:"income-override";id:string;month:string;amountOre?:number;maxOre?:number;date?:string;uncertain:boolean;skip:boolean;note?:string;rationale:string}
 | {kind:"income-overrides"}
 | {kind:"income-override-clear";id:string;month:string;rationale:string}
 | {kind:"forecast-plan-list"}
 | {kind:"forecast-plan-set";month:string;inOre:number;outOre:number;note?:string;rationale:string}
 | {kind:"forecast-plan-delete";month:string;rationale:string}
 | {kind:"forecast-snapshot-list"}
 | {kind:"forecast-snapshot-lock";month:string;inOre?:number;outOre?:number;fromPlan:boolean;startBalanceOre?:number;endBalanceOre?:number;note?:string;rationale:string}
 | {kind:"forecast-snapshot-delete";month:string;rationale:string}
 | {kind:"savings-list"}
 | {kind:"savings-add";name:string;kindVal:"goal"|"mission"|"wishlist";targetOre:number;savedOre:number;priority:number;targetDate?:string;wantedDate?:string;wantedPrecision?:"day"|"week"|"month";monthlyShareOre?:number;note?:string;rationale?:string}
 | {kind:"savings-update";id:string;name?:string;kindVal?:"goal"|"mission"|"wishlist";status?:"active"|"paused"|"completed"|"archived";targetOre?:number;savedOre?:number;priority?:number;targetDate?:string;wantedDate?:string;wantedPrecision?:"day"|"week"|"month";monthlyShareOre?:number|null;note?:string;rationale?:string}
 | {kind:"savings-promote";id:string;kindVal:"goal"|"mission";rationale?:string}
 | {kind:"savings-reorder";ids:string[]}
 | {kind:"savings-delete";id:string}
 | {kind:"budget-list"}
 | {kind:"budget-show";month:string}
 | {kind:"budget-set";month:string;incomeOre:number;rentOre:number;fixedOre:number;debtOre:number;familyOre:number;savingsOre:number;everydayOre:number;note?:string;rationale:string}
 | {kind:"budget-delete";month:string;rationale:string}
 | {kind:"budget-category-set";month:string;categoryKey:string;targetOre:number;note?:string;rationale:string}
 | {kind:"budget-category-delete";month:string;categoryKey:string;rationale:string}
 | {kind:"forecast-snapshot-compare";months:number}
 | { kind:"reconcile-run"; dryRun:boolean }
 | { kind:"reconcile-report"; month?:string }
 | { kind:"review-show"; id:string }
 | { kind:"review-resolve"; id:string; action:"confirm"|"reject"|"relink"; note:string; linkId?:string; draft?:{kind:LinkKind;source_ids:string[];target_ids:string[];mirror_ids:string[]} | {role:Exclude<AccountingRole,"ignored_duplicate"|"settlement">;liability_account_id?:string} }
 | { kind:"links-list" }
 | { kind:"links-create"; note:string; draft:{kind:LinkKind;source_ids:string[];target_ids:string[];mirror_ids:string[]}; linkId?:string }
 | { kind:"links-delete"; id:string; note:string }
 | { kind:"query"; table:DataTable; spec:ReadSpec }
 | { kind:"export"; from?:string; to?:string }
 | { kind:"summary"; by:SummaryBy; from?:string; to?:string }
 | { kind:"create"|"update"; table:DataTable; payload:DataRow; id?:string }
 | { kind:"remove"; table:"tags"|"entity_tags"|"notes"; id:string }
 | { kind:"bank-status"|"bank-sync"|"review-list"|"rules-list"|"suggestions-list" }
 | { kind:"review-set"; id:string; category:string; rule:boolean }
 | { kind:"rules-add"; pattern:string; category:string; priority:number }
 | { kind:"suggestions-accept"; id:string };
export const V2_HELP = [
 "debts list [--status active|in_plan|with_collector|disputed|settled|needs_review] | debts show --id UUID",
 "debts upsert --bulk (--file PATH | --data JSON)",
 '  Example row: {"id":"00000000-0000-4000-8000-000000000001","expected_updated_at":null,"rationale":"Reviewed synthetic claim","data":{"creditor":"Example creditor","original_amount_ore":50000,"remaining_balance_ore":50000,"kind":"loan","status":"active"},"items":[]}',
 "debts settle --id UUID --transaction UUID --kind instalment|partial|final [--principal SEK --fees SEK --interest SEK] --note TEXT",
 "debts link-invoices --id UUID --file PATH --note TEXT (replaces items)",
 "bills settle --id UUID --transaction UUID --note TEXT (one-off only)",
 "version [--json]; global --author LABEL (env MONEY_MONKEYS_AUTHOR; config author; default accountant)",
 "transfers suggest | transfers confirm --bulk --file PATH | transfers reject --bulk --file PATH",
 "spend classify --bulk --file PATH (principal, collector, invoice mirror or consumption; rationale and expected revision)",
 "assumptions upsert --file PATH | --data JSON; assumptions list [--history]",
 "categorise bulk | categories bulk | bills bulk | subscriptions bulk --file PATH | --data JSON (atomic, rationale per row)",
 "obligations upsert --file PATH | --data JSON --note TEXT [--replace --expected-revision N]",
 "obligations list [--status open|partial|settled|ignored] [--kind KIND]",
 "obligations show UUID",
 "documents import --file PATH | --data JSON (prefer a private file; never mix RFC 5322 Message-ID and Outlook item ID namespaces)",
 "documents list [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--uninterpreted]",
 "documents show MESSAGE_ID [--body] (bodies only with explicit --body)",
 "documents completeness [--from YYYY-MM] [--to YYYY-MM] (send ingested_message_ids to Maza; import only missing mail; interpret missing documents with obligations upsert)",
 "documents confirm-no-invoice --period-start YYYY-MM-DD --period-end YYYY-MM-DD --rationale TEXT [--evidence TEXT]",
 "income override --id UUID --month YYYY-MM --rationale TEXT [--amount SEK] [--amount-max SEK] [--date YYYY-MM-DD] [--uncertain true|false] [--skip true|false] [--note TEXT]",
 "forecast-plan list | set --month YYYY-MM --in SEK --out SEK --rationale TEXT [--note TEXT] | delete --month YYYY-MM --rationale TEXT",
 "forecast-snapshot list | lock --month YYYY-MM --rationale TEXT (--in SEK --out SEK | --from-plan) [--start-balance SEK] [--end-balance SEK] [--note TEXT] | delete --month YYYY-MM --rationale TEXT | compare [--months 1..12]",
 "savings list | add --name TEXT --target SEK [--saved SEK] [--kind goal|mission|wishlist] [--priority N] [--wanted YYYY-MM|YYYY-Www|YYYY-MM-DD] [--wanted-precision month|week|day] [--monthly-share SEK] [--target-date YYYY-MM-DD] [--note TEXT] [--rationale TEXT] | update --id UUID [...] | promote --id UUID [--kind goal|mission] [--rationale TEXT] | reorder --ids UUID,UUID | delete --id UUID",
 "budget list | show [--month YYYY-MM] | set --month YYYY-MM --income SEK [--rent SEK] --fixed SEK --debt SEK [--family SEK] --savings SEK --everyday SEK --rationale TEXT [--note TEXT] (0 kr allowed) | delete --month YYYY-MM --rationale TEXT | category-set --month YYYY-MM --category KEY --target SEK --rationale TEXT [--note TEXT] | category-delete --month YYYY-MM --category KEY --rationale TEXT",
 "income overrides | income override-clear --id UUID --month YYYY-MM --rationale TEXT",
 "export [--from YYYY-MM-DD] [--to YYYY-MM-DD]",
 "query TABLE [--where field=op:value ...] [--select field,field] [--order field:asc|desc] [--limit N]",
 "summary --by category|tag|counterparty|month [--from DATE] [--to DATE]",
 "create TABLE --data JSON | update TABLE ID --data JSON | remove tags|entity_tags|notes ID",
 "bank status | bank sync | review list | review set UUID --category ID_OR_NAME [--rule]",
 "review show UUID | review resolve UUID --action confirm|reject|relink --note TEXT [--role ROLE] [--liability-account UUID] [--link UUID] [--kind KIND --source UUID,UUID --target UUID,UUID --mirror UUID,UUID]",
 "links list | links create --kind KIND --source UUID,UUID --target UUID,UUID [--mirror UUID,UUID] [--replace UUID] --note TEXT | links delete UUID --note TEXT",
 "reconcile run [--dry-run] | reconcile report [--month YYYY-MM]",
 "rules list | rules add --pattern TEXT --category ID_OR_NAME [--priority N]",
 "suggestions list (legacy; no automatic suggestions; use accountant assumptions and bulk changes)",
].join("\n");
function objectJson(text:string) {
 try{return jsonObject(JSON.parse(text));}catch{throw new Error("Invalid JSON object.");}
}
export function parseV2(argv:readonly string[]):V2Command|null {
 const args=argv.filter(x=>x!=="--json");
 const top=args.shift();
 if(top==="debts"&&!(["list","show","upsert","settle","link-invoices"].includes(args[0]??"")))return null;
 if(top==="income"&&!(["override","overrides","override-clear"].includes(args[0]??"")))return null;
 if(top&&["categories","bills","subscriptions"].includes(top)&&args[0]!=="bulk"&&!(top==="bills"&&args[0]==="settle"))return null;
 if(!top||!["query","export","summary","create","update","remove","bank","review","rules","suggestions","links","reconcile","documents","obligations","assumptions","categorise","categories","bills","subscriptions","transfers","spend","debts","income","forecast-plan","forecast-snapshot","savings","budget"].includes(top))return null;
 if(argv.filter(x=>x==="--json").length>1)throw new Error("Duplicate --json.");
 function take(){const value=args.shift();if(!value||value.startsWith("--"))throw new Error("Missing argument.");return value;}
 function options(allowed:string[],switches:string[]=[]){
   const flags=new Map<string,string[]>();while(args.length){
     const key=args.shift()!;if(!key.startsWith("--")||!allowed.includes(key.slice(2)))throw new Error("Unknown option.");
     const name=key.slice(2);if(flags.has(name)&&name!=="where")throw new Error("Duplicate option.");
     const value=switches.includes(name)?"true":take();flags.set(name,[...(flags.get(name)??[]),value]);
   }
   return {get:(key:string)=>flags.get(key)?.[0],all:(key:string)=>flags.get(key)??[]};
 }
 const required=(value:string|undefined)=>{if(value===undefined)throw new Error("Missing required option.");return value;};
 if(top==="query"){
   const table=dataTable(take()),flags=options(["where","select","order","limit"]);
   const spec:ReadSpec={where:flags.all("where").map(value=>parseFilter(table,value))};
   const select=flags.get("select"),order=flags.get("order"),limit=flags.get("limit");
   if(select!==undefined)spec.select=select.split(",");
   if(order!==undefined){const match=/^([a-z_]+):(asc|desc)$/.exec(order);if(!match)throw new Error("Invalid order.");spec.order={field:match[1]!,ascending:match[2]==="asc"};}
   if(limit!==undefined){if(!/^\d+$/.test(limit))throw new Error("Invalid limit.");spec.limit=Number(limit);}else spec.limit=100;
   validateRead(table,spec);return {kind:top,table,spec};
 }
 if(top==="export"||top==="summary"){
   const flags=options(top==="summary"?["from","to","by"]:["from","to"]);
   const from=flags.get("from"),to=flags.get("to");dateFilters(from,to);
   const range={...(from?{from}:{}),...(to?{to}:{})};
   if(top==="export")return {kind:top,...range};
   const by=flags.get("by");if(!by||!["category","tag","counterparty","month"].includes(by))throw new Error("Invalid summary grouping.");
   return {kind:top,by:by as SummaryBy,...range};
 }
 if(top==="create"||top==="update"){
   const table=dataTable(take()),id=top==="update"?requireId(take()):undefined;
   const flags=options(["data"]);const payload=validateWrite(table,objectJson(required(flags.get("data"))),top==="update");
   return {kind:top,table,payload,...(id?{id}:{})};
 }
 if(top==="remove"){
   const table=take();if(table!=="tags"&&table!=="entity_tags"&&table!=="notes")throw new Error("Deletion is not allowed.");
   const id=requireId(take());options([]);return {kind:top,table,id};
 }
 const action=take();
 if(top==="debts"||top==="bills"&&action==="settle"){
   const note=(v:string|undefined)=>{if(!v?.trim()||v.length>2000)throw new Error("A debt settlement or change note is required (1–2000 characters).");return v.trim();};
   if(top==="debts"&&action==="list"){
     const flags=options(["status"]),status=flags.get("status");
     if(status!==undefined&&!["active","in_plan","with_collector","disputed","settled","needs_review"].includes(status))throw new Error("Invalid debt status.");
     return {kind:"debts-list",...(status?{status:status as DebtStatus}:{})};
   }
   if(top==="debts"&&action==="show"){const flags=options(["id"]);return {kind:"debts-show",id:requireId(required(flags.get("id")))};}
   if(top==="debts"&&action==="upsert"){
     const flags=options(["bulk","file","data"],["bulk"]),file=flags.get("file"),raw=flags.get("data");
     if(flags.get("bulk")!=="true"||(file===undefined)===(raw===undefined))throw new Error("Provide --bulk and exactly one of --file or --data.");
     if(file!==undefined)return {kind:"debts-upsert",file};
     let payload:unknown;try{payload=JSON.parse(raw!);}catch{throw new Error("Invalid debt batch: expected JSON.");}
     return {kind:"debts-upsert",payload};
   }
   if(top==="debts"&&action==="link-invoices"){const flags=options(["id","file","note"]);return {kind:"debts-link-invoices",id:requireId(required(flags.get("id"))),file:required(flags.get("file")),note:note(flags.get("note"))};}
   if(action==="settle"){
     const flags=options(top==="debts"?["id","transaction","kind","principal","fees","interest","note"]:["id","transaction","note"]);
     const id=requireId(required(flags.get("id"))),transaction=requireId(required(flags.get("transaction"))),rationale=note(flags.get("note"));
     if(top==="bills")return {kind:"bills-settle",id,transaction,note:rationale};
     const paymentKind=flags.get("kind");
     if(paymentKind!=="instalment"&&paymentKind!=="partial"&&paymentKind!=="final")throw new Error("Invalid debt payment kind.");
     const split=["principal","fees","interest"].map(k=>flags.get(k));
     if(split.some(v=>v!==undefined)&&split.some(v=>v===undefined))throw new Error("Provide all three payment components or none.");
     const applied=split[0]===undefined?undefined:{principal_ore:parseBalance(split[0]),fees_ore:parseBalance(split[1]!),interest_ore:parseBalance(split[2]!)};
     if(applied&&[applied.principal_ore,applied.fees_ore,applied.interest_ore].some(v=>v<0))throw new Error("Invalid payment component.");
     return {kind:"debts-settle",id,transaction,paymentKind,note:rationale,...(applied?{applied}:{})};
   }
   throw new Error("Unknown debt command.");
 }
 if(top==="transfers"||top==="spend"){
   if(top==="transfers"&&action==="suggest"){options([]);return {kind:"transfers-suggest"};}
   if(top==="transfers"?action!=="confirm"&&action!=="reject":action!=="classify")throw new Error("Unknown command.");
   const flags=options(["bulk","file","data"],["bulk"]),file=flags.get("file"),raw=flags.get("data");
   if(flags.get("bulk")!=="true"||(file===undefined)===(raw===undefined))throw new Error("Provide --bulk and exactly one of --file or --data.");
   let payload:unknown;if(raw!==undefined){try{payload=JSON.parse(raw);}catch{throw new Error("Invalid spend decision.");}}
   const kind=top==="spend"?"spend-classify":action==="confirm"?"transfers-confirm":"transfers-reject";
   return {kind,...(file!==undefined?{file}:{payload})};
 }
 if(top==="assumptions"||["categorise","categories","bills","subscriptions"].includes(top)){
   if(top==="assumptions"&&action==="list"){const flags=options(["history"],["history"]);return {kind:"assumptions-list",history:flags.get("history")==="true"};}
   if(top==="assumptions"?action!=="upsert":action!=="bulk")throw new Error("Unknown command.");
   const flags=options(["file","data"]),file=flags.get("file"),raw=flags.get("data");
   if((file===undefined)===(raw===undefined))throw new Error("Provide exactly one of --file or --data.");
   let payload:unknown;
   if(raw!==undefined){try{payload=JSON.parse(raw);}catch{throw new Error("Invalid accountant batch.");}}
   const entity=top==="categorise"?"transactions":top as "categories"|"bills"|"subscriptions";
   return {kind:top==="assumptions"?"assumptions-upsert":"accountant-bulk",...(top==="assumptions"?{}:{entity}),...(file!==undefined?{file}:{payload})};
 }
 if(top==="obligations"){
   if(action==="upsert"){
     const flags=options(["file","data","note","replace","expected-revision"],["replace"]),file=flags.get("file"),raw=flags.get("data"),note=flags.get("note");
     const replace=flags.get("replace")==="true",revision=flags.get("expected-revision");
     if(replace&&revision===undefined)throw new Error("Replacement requires an obligation ID and expected revision.");
     if(!replace&&revision!==undefined)throw new Error("Expected revision requires replacement mode.");
     if(revision!==undefined&&(!/^\d+$/.test(revision)||Number(revision)<1||Number(revision)>2147483647))throw new Error("Invalid obligation revision.");
     const replacement=replace?{replace:true,expectedRevision:Number(revision)}:{};
     if((file===undefined)===(raw===undefined))throw new Error("Provide exactly one of --file or --data.");
     if(!note||!note.trim()||note.length>2000)throw new Error("Obligation note is required.");
     if(file!==undefined)return {kind:"obligations-upsert",file,note,...replacement};
     let payload:unknown;try{payload=JSON.parse(raw!);}catch{throw new Error("Invalid obligation.");}
     if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("Invalid obligation.");
     validateObligationUpsert({...payload,note,replace,expected_revision:revision===undefined?null:Number(revision)});
     return {kind:"obligations-upsert",payload,note,...replacement};
   }
   if(action==="show"){const id=requireId(take());options([]);return {kind:"obligations-show",id};}
   if(action==="list"){
     const flags=options(["kind","status"]),kind=flags.get("kind"),status=flags.get("status");
     if(kind!==undefined&&!(OBLIGATION_KINDS as readonly string[]).includes(kind)||status!==undefined&&!(OBLIGATION_STATUSES as readonly string[]).includes(status))throw new Error("Invalid obligation.");
     return {kind:"obligations-list",...(kind?{obligationKind:kind as ObligationKind}:{}),...(status?{status:status as ObligationStatus}:{})};
   }
   throw new Error("Unknown command.");
 }
 if(top==="documents"){
   if(action==="import"){
     const flags=options(["file","data"]),file=flags.get("file"),raw=flags.get("data");
     if((file===undefined)===(raw===undefined))throw new Error("Provide exactly one of --file or --data.");
     if(file!==undefined)return {kind:"documents-import",file};
     let payload:unknown;try{payload=JSON.parse(raw!);}catch{throw new Error(DOCUMENT_INVALID);}
     return {kind:"documents-import",payload};
   }
   if(action==="show"){const messageId=requireMessageId(take()),flags=options(["body"],["body"]);return {kind:"documents-show",messageId,body:flags.get("body")==="true"};}
   if(action==="list"||action==="completeness"){
     const flags=options(action==="list"?["from","to","uninterpreted"]:["from","to"],["uninterpreted"]);
     const from=flags.get("from"),to=flags.get("to");validateDocumentRange(from,to,action==="completeness");
     const range={...(from!==undefined?{from}:{}),...(to!==undefined?{to}:{})};
     return action==="list"?{kind:"documents-list",...range,uninterpreted:flags.get("uninterpreted")==="true"}:{kind:"documents-completeness",...range};
   }
   if(action==="confirm-no-invoice"){
     const flags=options(["period-start","period-end","rationale","evidence"]);
     const periodStart=required(flags.get("period-start")),periodEnd=required(flags.get("period-end")),rationale=required(flags.get("rationale")).trim();
     if(!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)||!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)||!rationale||rationale.length>2000)throw new Error("Invalid invoice period resolution.");
     const evidence=flags.get("evidence")?.trim();
     return {kind:"documents-confirm-no-invoice",periodStart,periodEnd,rationale,...(evidence?{evidence}:{})};
   }
   throw new Error("Unknown command.");
 }
 if(top==="income"){
   if(action==="overrides"){options([]);return {kind:"income-overrides"};}
   if(action==="override-clear"){
     const flags=options(["id","month","rationale"]);
     return {kind:"income-override-clear",id:requireId(required(flags.get("id"))),month:required(flags.get("month")),rationale:required(flags.get("rationale")).trim()};
   }
   if(action==="override"){
     const flags=options(["id","month","amount","amount-max","date","uncertain","skip","note","rationale"]);
     const skip=(flags.get("skip")??"false")==="true",uncertain=(flags.get("uncertain")??"false")==="true";
     const month=required(flags.get("month"));
     if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error("Invalid income override.");
     const rationale=required(flags.get("rationale")).trim();
     if(!rationale||rationale.length>2000)throw new Error("Invalid income override.");
     if(!skip&&!flags.get("amount"))throw new Error("Invalid income override.");
     const date=flags.get("date"),note=flags.get("note");
     return {kind:"income-override",id:requireId(required(flags.get("id"))),month,uncertain,skip,rationale,...(flags.get("amount")?{amountOre:parseSek(flags.get("amount")!)}:{}),...(flags.get("amount-max")?{maxOre:parseSek(flags.get("amount-max")!)}:{}),...(date?{date}:{}),...(note?{note}:{})};
   }
   throw new Error("Unknown command.");
 }
 const kinds=["klarna_direct_charge","klarna_invoice_payment","internal_transfer","duplicate"];
 const readDraft=(flags:ReturnType<typeof options>)=>{
   const kind=required(flags.get("kind"));
   if(!kinds.includes(kind))throw new Error("Invalid link kind.");
   const ids=(value:string)=>value.split(",").map(requireId);
   const source_ids=ids(required(flags.get("source"))),target_ids=ids(required(flags.get("target")));
   const mirror_ids=flags.get("mirror")?ids(flags.get("mirror")!):[];
   const all=[...source_ids,...target_ids,...mirror_ids];
   if(new Set(all).size!==all.length||source_ids.length>32||target_ids.length>32||mirror_ids.length>32)throw new Error("Invalid link members.");
   return {kind:kind as LinkKind,source_ids,target_ids,mirror_ids};
 };
 const note=(flags:ReturnType<typeof options>)=>{
   const value=required(flags.get("note")).trim();
   if(!value||value.length>2000)throw new Error("A reconciliation note is required (1–2000 characters).");
   return value;
 };
 if(top==="reconcile"){
   if(action==="run"){const flags=options(["dry-run"],["dry-run"]);return {kind:"reconcile-run",dryRun:flags.get("dry-run")==="true"};}
   if(action==="report"){const flags=options(["month"]),month=flags.get("month");if(month!==undefined&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error("Invalid month.");return {kind:"reconcile-report",...(month?{month}:{})};}
 }
 if(top==="links"){
   if(action==="list"){options([]);return {kind:"links-list"};}
   if(action==="create"){const flags=options(["kind","source","target","mirror","replace","note"]);const replace=flags.get("replace");return {kind:"links-create",note:note(flags),draft:readDraft(flags),...(replace?{linkId:requireId(replace)}:{})};}
   if(action==="delete"){const id=requireId(take()),flags=options(["note"]);return {kind:"links-delete",id,note:note(flags)};}
 }
 if(top==="review"&&action==="show"){const id=requireId(take());options([]);return {kind:"review-show",id};}
 if(top==="review"&&action==="resolve"){
   const id=requireId(take()),flags=options(["action","note","link","role","liability-account","kind","source","target","mirror"]);
   const decision=flags.get("action");
   if(decision!=="confirm"&&decision!=="reject"&&decision!=="relink")throw new Error("Invalid review action.");
   const role=flags.get("role"),liability=flags.get("liability-account"),link=flags.get("link");
   if(role!==undefined&&!["spend","income","transfer","debt_repayment","refund"].includes(role))throw new Error("Invalid accounting role.");
   if(role&&link||decision!=="confirm"&&(role||liability)||liability&&!role||decision!=="relink"&&["kind","source","target","mirror"].some(key=>flags.get(key)!==undefined))throw new Error("Invalid review options.");
   const draft=decision==="relink"?readDraft(flags):role?{role:role as Exclude<AccountingRole,"ignored_duplicate"|"settlement">,...(liability?{liability_account_id:requireId(liability)}:{})}:undefined;
   return {kind:"review-resolve",id,action:decision,note:note(flags),...(link?{linkId:requireId(link)}:{}),...(draft?{draft}:{})};
 }
 if(top==="bank"&&(action==="status"||action==="sync")){options([]);return {kind:action==="status"?"bank-status":"bank-sync"};}
 if(top==="review"&&action==="list"){options([]);return {kind:"review-list"};}
 if(top==="review"&&action==="set"){const id=requireId(take()),flags=options(["category","rule"],["rule"]);return {kind:"review-set",id,category:required(flags.get("category")),rule:flags.get("rule")==="true"};}
 if(top==="rules"&&action==="list"){options([]);return {kind:"rules-list"};}
 if(top==="rules"&&action==="add"){const flags=options(["pattern","category","priority"]);const raw=flags.get("priority")??"0";if(!/^-?\d+$/.test(raw))throw new Error("Invalid priority.");return {kind:"rules-add",pattern:required(flags.get("pattern")),category:required(flags.get("category")),priority:Number(raw)};}
 if(top==="suggestions"&&action==="list"){options([]);return {kind:"suggestions-list"};}
 if(top==="suggestions"&&action==="accept"){const id=take();options([]);return {kind:"suggestions-accept",id};}
 if(top==="savings"){
   const reqKind=(v:string|undefined,def:"goal"|"mission"|"wishlist"="goal")=>{const k=(v??def);if(k!=="goal"&&k!=="mission"&&k!=="wishlist")throw new Error("Invalid savings kind.");return k;};
   const reqStatus=(v:string)=>{if(v!=="active"&&v!=="paused"&&v!=="completed"&&v!=="archived")throw new Error("Invalid savings status.");return v;};
   if(action==="list"){options([]);return {kind:"savings-list"};}
   const reqWanted=(v:string)=>{if(!/^(\d{4}-(0[1-9]|1[0-2])(-\d{2})?|\d{4}-W(0[1-9]|[1-4]\d|5[0-3]))$/.test(v))throw new Error("Invalid --wanted (expected YYYY-MM, YYYY-Www, or YYYY-MM-DD).");return v;};
   const reqPrec=(v:string)=>{if(v!=="day"&&v!=="week"&&v!=="month")throw new Error("Invalid --wanted-precision.");return v;};
   if(action==="add"){
     const flags=options(["name","target","saved","kind","priority","target-date","wanted","wanted-precision","monthly-share","note","rationale"]);
     const name=required(flags.get("name")).trim();if(!name)throw new Error("Missing --name.");
     const targetOre=parseSek(required(flags.get("target")));
     const savedOre=flags.get("saved")!==undefined?parseNonNegativeSek(flags.get("saved")!):0;
     const priority=flags.get("priority")!==undefined?Number(flags.get("priority")):0;
     if(!Number.isInteger(priority)||priority<0)throw new Error("Invalid --priority.");
     const targetDate=flags.get("target-date");if(targetDate&&!/^\d{4}-\d{2}-\d{2}$/.test(targetDate))throw new Error("Invalid --target-date.");
     const wantedDate=flags.get("wanted")?reqWanted(flags.get("wanted")!.trim()):undefined;
     const wantedPrecision=flags.get("wanted-precision")?reqPrec(flags.get("wanted-precision")!.trim()):undefined;
     const monthlyShareOre=flags.get("monthly-share")!==undefined?parseNonNegativeSek(flags.get("monthly-share")!):undefined;
     return {kind:"savings-add",name,kindVal:reqKind(flags.get("kind")),targetOre,savedOre,priority,...(targetDate?{targetDate}:{}),...(wantedDate?{wantedDate}:{}),...(wantedPrecision?{wantedPrecision}:{}),...(monthlyShareOre!==undefined?{monthlyShareOre}:{}),...(flags.get("note")?{note:flags.get("note")!.trim()}:{}),...(flags.get("rationale")?{rationale:flags.get("rationale")!.trim()}:{})};
   }
   if(action==="update"){
     const flags=options(["id","name","target","saved","kind","status","priority","target-date","wanted","wanted-precision","monthly-share","note","rationale"]);
     const id=requireId(required(flags.get("id")));
     const out:{kind:"savings-update";id:string;name?:string;kindVal?:"goal"|"mission"|"wishlist";status?:"active"|"paused"|"completed"|"archived";targetOre?:number;savedOre?:number;priority?:number;targetDate?:string;wantedDate?:string;wantedPrecision?:"day"|"week"|"month";monthlyShareOre?:number|null;note?:string;rationale?:string}={kind:"savings-update",id};
     if(flags.get("name")!==undefined)out.name=flags.get("name")!.trim();
     if(flags.get("kind")!==undefined)out.kindVal=reqKind(flags.get("kind"));
     if(flags.get("status")!==undefined)out.status=reqStatus(flags.get("status")!);
     if(flags.get("target")!==undefined)out.targetOre=parseSek(flags.get("target")!);
     if(flags.get("saved")!==undefined)out.savedOre=parseNonNegativeSek(flags.get("saved")!);
     if(flags.get("priority")!==undefined){const p=Number(flags.get("priority"));if(!Number.isInteger(p)||p<0)throw new Error("Invalid --priority.");out.priority=p;}
     if(flags.get("target-date")!==undefined)out.targetDate=flags.get("target-date")!;
     if(flags.get("wanted")!==undefined)out.wantedDate=reqWanted(flags.get("wanted")!.trim());
     if(flags.get("wanted-precision")!==undefined)out.wantedPrecision=reqPrec(flags.get("wanted-precision")!.trim());
     if(flags.get("monthly-share")!==undefined)out.monthlyShareOre=flags.get("monthly-share")!.trim()===""?null:parseNonNegativeSek(flags.get("monthly-share")!);
     if(flags.get("note")!==undefined)out.note=flags.get("note")!.trim();
     if(flags.get("rationale")!==undefined)out.rationale=flags.get("rationale")!.trim();
     return out;
   }
   if(action==="promote"){
     const flags=options(["id","kind","rationale"]);
     const k=flags.get("kind")??"goal";if(k!=="goal"&&k!=="mission")throw new Error("Promote kind must be goal or mission.");
     return {kind:"savings-promote",id:requireId(required(flags.get("id"))),kindVal:k,...(flags.get("rationale")?{rationale:flags.get("rationale")!.trim()}:{})};
   }
   if(action==="reorder"){
     const flags=options(["ids"]);
     const ids=required(flags.get("ids")).split(",").map(s=>requireId(s.trim()));
     if(!ids.length)throw new Error("Missing --ids.");
     return {kind:"savings-reorder",ids};
   }
   if(action==="delete"){
     const flags=options(["id"]);
     return {kind:"savings-delete",id:requireId(required(flags.get("id")))};
   }
   throw new Error("Unknown command.");
 }
 if(top==="budget"){
   const reqMonth=(v:string|undefined)=>{const m=required(v);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))throw new Error("Invalid --month (expected YYYY-MM).");return m;};
   const reqRat=(v:string|undefined)=>{const r=required(v).trim();if(!r||r.length>2000)throw new Error("Invalid --rationale.");return r;};
   if(action==="list"){options([]);return {kind:"budget-list"};}
   if(action==="show"){
     const flags=options(["month"]);
     const month=flags.get("month")?reqMonth(flags.get("month")):"";
     return {kind:"budget-show",month};
   }
   if(action==="set"){
     const flags=options(["month","income","rent","fixed","debt","family","savings","everyday","note","rationale"]);
     const noteVal=flags.get("note")?.trim();
     return {kind:"budget-set",month:reqMonth(flags.get("month")),incomeOre:parseNonNegativeSek(required(flags.get("income"))),rentOre:flags.get("rent")!==undefined?parseNonNegativeSek(flags.get("rent")!):0,fixedOre:parseNonNegativeSek(required(flags.get("fixed"))),debtOre:parseNonNegativeSek(required(flags.get("debt"))),familyOre:flags.get("family")!==undefined?parseNonNegativeSek(flags.get("family")!):0,savingsOre:parseNonNegativeSek(required(flags.get("savings"))),everydayOre:parseNonNegativeSek(required(flags.get("everyday"))),rationale:reqRat(flags.get("rationale")),...(noteVal?{note:noteVal}:{})};
   }
   if(action==="delete"){
     const flags=options(["month","rationale"]);
     return {kind:"budget-delete",month:reqMonth(flags.get("month")),rationale:reqRat(flags.get("rationale"))};
   }
   if(action==="category-set"){
     const flags=options(["month","category","target","note","rationale"]);
     const categoryKey=required(flags.get("category")).trim();if(!categoryKey)throw new Error("Missing --category.");
     const noteVal=flags.get("note")?.trim();
     return {kind:"budget-category-set",month:reqMonth(flags.get("month")),categoryKey,targetOre:parseNonNegativeSek(required(flags.get("target"))),rationale:reqRat(flags.get("rationale")),...(noteVal?{note:noteVal}:{})};
   }
   if(action==="category-delete"){
     const flags=options(["month","category","rationale"]);
     const categoryKey=required(flags.get("category")).trim();if(!categoryKey)throw new Error("Missing --category.");
     return {kind:"budget-category-delete",month:reqMonth(flags.get("month")),categoryKey,rationale:reqRat(flags.get("rationale"))};
   }
   throw new Error("Unknown command.");
 }
  if(top==="forecast-plan"){
   const reqMonth=(v:string|undefined)=>{const m=required(v);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))throw new Error("Invalid month (expected YYYY-MM).");return m;};
   const reqRat=(v:string|undefined)=>{const r=required(v).trim();if(!r||r.length>2000)throw new Error("Rationale is required (1–2000 characters).");return r;};
   if(action==="list"){options([]);return {kind:"forecast-plan-list"};}
   if(action==="set"){
     const flags=options(["month","in","out","note","rationale"]);
     const month=reqMonth(flags.get("month"));
     const inOre=parseBalance(required(flags.get("in")));
     const outOre=parseBalance(required(flags.get("out")));
     const noteVal=flags.get("note")?.trim();
     return {kind:"forecast-plan-set",month,inOre,outOre,rationale:reqRat(flags.get("rationale")),...(noteVal?{note:noteVal}:{})};
   }
   if(action==="delete"){
     const flags=options(["month","rationale"]);
     return {kind:"forecast-plan-delete",month:reqMonth(flags.get("month")),rationale:reqRat(flags.get("rationale"))};
   }
   throw new Error("Unknown command.");
 }
 if(top==="forecast-snapshot"){
   const reqMonth=(v:string|undefined)=>{const m=required(v);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))throw new Error("Invalid month (expected YYYY-MM).");return m;};
   const reqRat=(v:string|undefined)=>{const r=required(v).trim();if(!r||r.length>2000)throw new Error("Rationale is required (1–2000 characters).");return r;};
   if(action==="list"){options([]);return {kind:"forecast-snapshot-list"};}
   if(action==="lock"){
     const flags=options(["month","in","out","from-plan","start-balance","end-balance","note","rationale"],["from-plan"]);
     const month=reqMonth(flags.get("month"));
     const fromPlan=flags.get("from-plan")==="true";
     const inRaw=flags.get("in"),outRaw=flags.get("out");
     if(fromPlan&&(inRaw!==undefined||outRaw!==undefined))throw new Error("Use either --from-plan or --in/--out, not both.");
     if(!fromPlan&&(inRaw===undefined||outRaw===undefined))throw new Error("Provide --in and --out, or pass --from-plan.");
     const startRaw=flags.get("start-balance"),endRaw=flags.get("end-balance"),noteVal=flags.get("note")?.trim();
     return {
       kind:"forecast-snapshot-lock",
       month,
       fromPlan,
       ...(inRaw!==undefined?{inOre:parseBalance(inRaw)}:{}),
       ...(outRaw!==undefined?{outOre:parseBalance(outRaw)}:{}),
       ...(startRaw!==undefined?{startBalanceOre:parseCurrentBalance(startRaw)}:{}),
       ...(endRaw!==undefined?{endBalanceOre:parseCurrentBalance(endRaw)}:{}),
       ...(noteVal?{note:noteVal}:{}),
       rationale:reqRat(flags.get("rationale")),
     };
   }
   if(action==="delete"){
     const flags=options(["month","rationale"]);
     return {kind:"forecast-snapshot-delete",month:reqMonth(flags.get("month")),rationale:reqRat(flags.get("rationale"))};
   }
   if(action==="compare"){
     const flags=options(["months"]);
     const raw=flags.get("months")??"6";
     if(!/^\d+$/.test(raw)||Number(raw)<1||Number(raw)>12)throw new Error("Months must be an integer from 1 to 12.");
     return {kind:"forecast-snapshot-compare",months:Number(raw)};
   }
   throw new Error("Unknown command.");
 }
 throw new Error("Unknown command.");
}
// Only fixed, owner-bound debt RPC messages are exposed; strip control characters.
export function debtWriteError(message:string|undefined):string{
 if(message&&(/^(Invalid debt batch:|Invalid debt settlement:|Invalid bill settlement:)/.test(message))){
   // Row constraint/cast details may contain arbitrary user strings. Preserve explicit
   // row errors, but not raw PostgreSQL failing-row or input diagnostics.
   const clean=message.replace(/[\u0000-\u001f\u007f]/g," ").slice(0,2000);
   return clean;
 }
 return "Accountant write failed. Check values, permissions and migration.";
}
export async function executeV2(command:V2Command,client:MoneyMonkeysClient,userId:string,today:string):Promise<unknown>{
 const data=createDataAccess(client,userId),bank=createBankRepository(client,userId),reconcile=createReconciliationRepository(client,userId),documents=createDocumentRepository(client,userId),obligations=createObligationRepository(client,userId);
 switch(command.kind){
 case "debts-list":case "debts-show":{
   const snapshot=await createFinanceRepository(client,userId).load();
   const ledger=buildDebtLedger(snapshot,workspaceJudgements({...EMPTY_WORKSPACE_EXTRAS,plans:snapshot.workspacePlans??[]},today.slice(0,7)),today);
   if(command.kind==="debts-list")return {...ledger,items:ledger.items.filter(i=>!command.status||i.status===command.status),settled:ledger.settled.filter(()=>!command.status||command.status==="settled")};
   const item=[...ledger.items,...ledger.settled].find(i=>i.id==="debt:"+command.id||i.id===command.id);
   if(!item)throw new Error("Record not found.");return item;
 }
 case "debts-upsert":case "debts-link-invoices":{
   let input:unknown=command.kind==="debts-upsert"?command.payload:undefined;
   if(command.file!==undefined){try{input=JSON.parse(await readFile(command.file,"utf8"));}catch{throw new Error("Could not read document JSON file.");}}
   let rows:unknown[];
   if(command.kind==="debts-link-invoices"){
     if(!Array.isArray(input))throw new Error("Invalid debt batch: items must be an array.");
     const existing=(await data.read("debts",{where:[{field:"id",op:"eq",value:command.id}]}))[0];
     if(!existing)throw new Error("Record not found.");
     rows=[{id:command.id,expected_updated_at:existing.updated_at,rationale:command.note,data:{},items:input}];
   }else rows=Array.isArray(input)?input:[input];
   if(!rows.length||rows.length>100||Buffer.byteLength(JSON.stringify(rows),"utf8")>500000||rows.some(row=>!row||typeof row!=="object"||Array.isArray(row)))throw new Error("Invalid debt batch: expected 1–100 rows.");
   const result=await client.rpc("apply_debt_changes",{p_rows:rows as Json});
   if(result.error||result.data===null)throw new Error(debtWriteError(result.error?.message));
   return {rows:result.data};
 }
 case "debts-settle":case "bills-settle":{
   const result=command.kind==="debts-settle"?await client.rpc("settle_debt_with_transaction",{p_debt_id:command.id,p_transaction_id:command.transaction,p_kind:command.paymentKind,p_rationale:command.note,...(command.applied?{p_applied:command.applied}:{})}):await client.rpc("settle_bill_with_transaction",{p_bill_id:command.id,p_transaction_id:command.transaction,p_rationale:command.note});
   if(result.error||result.data===null)throw new Error(debtWriteError(result.error?.message));
   return result.data;
 }
 case "transfers-suggest":{
   const snapshot=await reconcile.load();
   return {rows:suggestTransfers(snapshot.transactions,snapshot.accounts,snapshot.links)};
 }
 case "transfers-confirm":case "transfers-reject":case "spend-classify":{
   let input=command.payload;
   if(command.file!==undefined){try{input=JSON.parse(await readFile(command.file,"utf8"));}catch{throw new Error("Could not read document JSON file.");}}
   const rows=Array.isArray(input)?input:[input];
   if(!rows.length||rows.length>100||rows.some(row=>!row||typeof row!=="object"||Array.isArray(row))||JSON.stringify(rows).length>500000)throw new Error("Invalid spend decision.");
   const result=command.kind==="spend-classify"?await client.rpc("upsert_spend_judgements",{p_rows:rows as Json}):await client.rpc("decide_transfers",{p_action:command.kind==="transfers-confirm"?"confirm":"reject",p_rows:rows as Json});
   if(result.error||result.data===null){
     const allowed=["Invalid spend decision.","Invalid transfer pair.","Transaction already has a confirmed link.","Invalid Klarna invoice mirror.","Accountant revision changed. Reload and retry.","Amounts must be integer öre.","Invalid author label."];
     throw new Error(result.error&&allowed.includes(result.error.message)?result.error.message:"Spend decision failed. Check values, permissions and migration.");
   }
   return {rows:result.data};
 }
 case "assumptions-list":{
   const rows=await data.read("forecast_assumptions");
   if(command.history)return {rows};
   const latest=new Map<string,DataRow>();
   for(const row of rows){const key=String(row.assumption_id);if(Number(row.revision)>Number(latest.get(key)?.revision??0))latest.set(key,row);}
   return {rows:[...latest.values()].sort((a,b)=>String(a.expected_date).localeCompare(String(b.expected_date))||String(a.assumption_id).localeCompare(String(b.assumption_id)))};
 }
 case "assumptions-upsert":case "accountant-bulk":{
   let input=command.payload;
   if(command.file!==undefined){try{input=JSON.parse(await readFile(command.file,"utf8"));}catch{throw new Error("Could not read document JSON file.");}}
   const rows=Array.isArray(input)?input:[input];
   if(!rows.length||rows.length>100||rows.some(row=>!row||typeof row!=="object"||Array.isArray(row))||JSON.stringify(rows).length>500000)throw new Error("Invalid accountant batch.");
   const result=command.kind==="assumptions-upsert"?await client.rpc("upsert_forecast_assumptions",{p_rows:rows as Json}):await client.rpc("apply_accountant_changes",{p_entity:command.entity!,p_rows:rows as Json});
   if(result.error||result.data===null){
     const allowed=["Invalid accountant batch.","Accountant revision changed. Reload and retry.","Invoice assumption already exists. Revise or withdraw it.","Category not found or ambiguous.","Category keys are immutable.","Amounts must be integer öre."];
     throw new Error(result.error&&allowed.includes(result.error.message)?result.error.message:"Accountant write failed. Check values, permissions and migration.");
   }
   return {rows:result.data};
 }
 case "obligations-upsert":{
   let input=command.payload;
   if(command.file!==undefined){try{input=JSON.parse(await readFile(command.file,"utf8"));}catch{throw new Error("Could not read document JSON file.");}}
   return obligations.upsert(input,command.note,command);
 }
 case "obligations-list":return obligations.list({...(command.status?{status:command.status}:{}),...(command.obligationKind?{kind:command.obligationKind}:{})});
 case "obligations-show":return obligations.show(command.id);
 case "documents-import":{
   let input=command.payload;
   if(command.file!==undefined){try{input=JSON.parse(await readFile(command.file,"utf8"));}catch{throw new Error("Could not read document JSON file.");}}
   return documents.importDocuments(input);
 }
 case "documents-list":return documents.list(command);
 case "documents-show":return documents.show(command.messageId,command.body);
 case "documents-completeness":return documents.completeness({... (command.from?{from:command.from}:{}),...(command.to?{to:command.to}:{})});
 case "documents-confirm-no-invoice":{
   const result=await client.rpc("confirm_no_klarna_invoice",{p_period_start:command.periodStart,p_period_end:command.periodEnd,p_rationale:command.rationale,p_evidence_note:command.evidence??null});
   if(result.error||result.data===null)throw new Error(result.error?.message==="Invoice evidence already exists for this period."||result.error?.message==="Invalid invoice period resolution."?result.error.message:"Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "income-overrides":return {rows:await data.read("income_occurrence_overrides")};
 case "income-override":{
   const result=await client.rpc("upsert_income_occurrence_override",{p_row:{income_source_id:command.id,occurrence_month:command.month,occurrence_date:command.date??null,amount_ore:command.amountOre??null,max_amount_ore:command.maxOre??null,uncertain:command.uncertain,skip:command.skip,note:command.note??null,rationale:command.rationale}});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "income-override-clear":{
   const result=await client.rpc("clear_income_occurrence_override",{p_income_source_id:command.id,p_occurrence_month:command.month,p_rationale:command.rationale});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "savings-list":{
   const rows=await data.read("savings_goals");
   return {rows};
 }
 case "savings-add":{
   const result=await client.rpc("upsert_savings_goal",{p_row:{name:command.name,kind:command.kindVal,status:"active",target_ore:command.targetOre,saved_ore:command.savedOre,priority:command.priority,target_date:command.targetDate??null,wanted_date:command.wantedDate??null,...(command.wantedPrecision?{wanted_precision:command.wantedPrecision}:{}),...(command.monthlyShareOre!==undefined?{monthly_share_ore:command.monthlyShareOre}:{}),note:command.note??null,rationale:command.rationale??null,created_by:"grok"}});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not create savings goal.");
   return result.data;
 }
 case "savings-update":{
   const existing=(await data.read("savings_goals") as unknown as Array<{id:string;name:string;kind:string;status:string;target_ore:number;saved_ore:number;priority:number;target_date:string|null;wanted_date?:string|null;wanted_precision?:string;monthly_share_ore?:number|null;note:string|null;rationale:string|null}>).find(r=>r.id===command.id);
   if(!existing)throw new Error("Savings goal not found.");
   const result=await client.rpc("upsert_savings_goal",{p_row:{id:command.id,name:command.name??existing.name,kind:command.kindVal??existing.kind,status:command.status??existing.status,target_ore:command.targetOre??existing.target_ore,saved_ore:command.savedOre??existing.saved_ore,priority:command.priority??existing.priority,target_date:command.targetDate!==undefined?command.targetDate:existing.target_date,wanted_date:command.wantedDate!==undefined?command.wantedDate:(existing.wanted_date??null),...(command.wantedPrecision?{wanted_precision:command.wantedPrecision}:existing.wanted_precision?{wanted_precision:existing.wanted_precision}:{}),monthly_share_ore:command.monthlyShareOre!==undefined?command.monthlyShareOre:(existing.monthly_share_ore??null),note:command.note!==undefined?command.note:existing.note,rationale:command.rationale!==undefined?command.rationale:existing.rationale,created_by:"grok"}});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not update savings goal.");
   return result.data;
 }
 case "savings-promote":{
   const existing=(await data.read("savings_goals") as unknown as Array<{id:string;name:string;status:string;target_ore:number;saved_ore:number;priority:number;target_date:string|null;note:string|null;rationale:string|null}>).find(r=>r.id===command.id);
   if(!existing)throw new Error("Savings goal not found.");
   const result=await client.rpc("upsert_savings_goal",{p_row:{id:command.id,name:existing.name,kind:command.kindVal,status:"active",target_ore:existing.target_ore,saved_ore:existing.saved_ore,priority:existing.priority,target_date:existing.target_date,note:existing.note,rationale:command.rationale??existing.rationale,created_by:"grok"}});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not promote wishlist item.");
   return result.data;
 }
 case "savings-reorder":{
   const result=await client.rpc("reorder_savings_goals",{p_ids:command.ids});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not reorder savings goals.");
   return result.data;
 }
 case "savings-delete":{
   const result=await client.rpc("delete_savings_goal",{p_id:command.id});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not delete savings goal.");
   return result.data;
 }
 case "budget-list":{
   const [budgets,targets]=await Promise.all([data.read("monthly_budgets"),data.read("budget_category_targets")]);
   return {budgets,targets};
 }
 case "budget-show":{
   const month=command.month||today.slice(0,7);
   const [budgets,targets]=await Promise.all([data.read("monthly_budgets"),data.read("budget_category_targets")]);
   return {month,budget:(budgets as Array<{year_month?:string}>).find(b=>b.year_month===month)??null,targets:(targets as Array<{year_month?:string}>).filter(t=>t.year_month===month)};
 }
 case "budget-set":{
   const result=await client.rpc("upsert_monthly_budget",{p_row:{year_month:command.month,income_ore:command.incomeOre,rent_ore:command.rentOre,fixed_bills_ore:command.fixedOre,debt_repayments_ore:command.debtOre,family_repayments_ore:command.familyOre,planned_savings_ore:command.savingsOre,everyday_budget_ore:command.everydayOre,note:command.note??null,rationale:command.rationale,created_by:"grok"}});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not save monthly budget.");
   return result.data;
 }
 case "budget-delete":{
   const result=await client.rpc("delete_monthly_budget",{p_year_month:command.month,p_rationale:command.rationale});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not delete monthly budget.");
   return result.data;
 }
 case "budget-category-set":{
   const result=await client.rpc("upsert_budget_category_target",{p_row:{year_month:command.month,category_key:command.categoryKey,target_ore:command.targetOre,note:command.note??null,rationale:command.rationale,created_by:"grok"}});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not save budget category target.");
   return result.data;
 }
 case "budget-category-delete":{
   const result=await client.rpc("delete_budget_category_target",{p_year_month:command.month,p_category_key:command.categoryKey,p_rationale:command.rationale});
   if(result.error||result.data===null)throw new Error(result.error?.message||"Could not delete budget category target.");
   return result.data;
 }
  case "forecast-plan-list":{
   const rows=(await data.read("forecast_monthly_plans")).sort((a,b)=>String(a.year_month).localeCompare(String(b.year_month)));
   const snapshot=await createFinanceRepository(client,userId).load();
   const startBalanceOre=planningBalance(snapshot,today)?.amount_ore??null;
   const rolling=buildRolling12MonthBalance({startMonth:today.slice(0,7),startBalanceOre,plans:rows as unknown as ForecastMonthlyPlan[]});
   return {rows,rolling};
 }
 case "forecast-plan-set":{
   const result=await client.rpc("upsert_forecast_monthly_plan",{p_row:{year_month:command.month,expected_in_ore:command.inOre,expected_out_ore:command.outOre,note:command.note??null,rationale:command.rationale}});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "forecast-plan-delete":{
   const result=await client.rpc("delete_forecast_monthly_plan",{p_year_month:command.month,p_rationale:command.rationale});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "forecast-snapshot-list":{
   const rows=(await data.read("forecast_monthly_snapshots")).sort((a,b)=>String(a.year_month).localeCompare(String(b.year_month)));
   return {rows};
 }
 case "forecast-snapshot-lock":{
   let inOre=command.inOre,outOre=command.outOre,note=command.note??null;
   if(command.fromPlan){
     const plans=await data.read("forecast_monthly_plans");
     const match=plans.find(p=>String(p.year_month)===command.month);
     if(!match)throw new Error("No recorded monthly forecast plan found for "+command.month+".");
     inOre=Number(match.expected_in_ore);
     outOre=Number(match.expected_out_ore);
     if(note===null&&typeof match.note==="string")note=match.note;
   }
   const result=await client.rpc("upsert_forecast_monthly_snapshot",{p_row:{year_month:command.month,expected_in_ore:inOre!,expected_out_ore:outOre!,expected_start_balance_ore:command.startBalanceOre??null,expected_end_balance_ore:command.endBalanceOre??null,note,rationale:command.rationale}});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "forecast-snapshot-delete":{
   const result=await client.rpc("delete_forecast_monthly_snapshot",{p_year_month:command.month,p_rationale:command.rationale});
   if(result.error||result.data===null)throw new Error("Accountant write failed. Check values, permissions and migration.");
   return result.data;
 }
 case "forecast-snapshot-compare":{
   const snapshot=await createFinanceRepository(client,userId).load();
   const judgements=workspaceJudgements({...EMPTY_WORKSPACE_EXTRAS,plans:snapshot.workspacePlans??[]},today.slice(0,7));
   return buildExpectedVsActual({snapshot,judgements,currentMonth:today.slice(0,7),snapshots:(snapshot.forecastMonthlySnapshots??[]) as ForecastMonthlySnapshot[],monthCount:command.months});
 }
 case "reconcile-run":return reconcile.run(today,command.dryRun);
 case "reconcile-report":return reconcile.report(command.month??today.slice(0,7));
 case "review-show":return reconcile.show(command.id);
 case "review-resolve":return reconcile.decide({action:command.action,reviewId:command.id,note:command.note,author:"grok",...(command.linkId?{linkId:command.linkId}:{}),...(command.draft?{draft:command.draft}:{})});
 case "links-list":return {rows:await reconcile.links()};
 case "links-create":return reconcile.decide({action:command.linkId?"relink":"create",note:command.note,author:"grok",draft:command.draft,...(command.linkId?{linkId:command.linkId}:{})});
 case "links-delete":return reconcile.decide({action:"reject",linkId:command.id,note:command.note,author:"grok"});
 case "query":return {table:command.table,rows:await data.read(command.table,command.spec)};
 case "export":{
   const snapshot=await obligations.accounting();
   const inRange=(date:string)=>(!command.from||date>=command.from)&&(!command.to||date<=command.to);
   const tx=snapshot.transactions.filter(row=>inRange(row.transaction_date)),lines=snapshot.lines.filter(row=>inRange(row.spend_date));
   const included={transactions:tx,obligations:snapshot.obligations,obligation_sources:snapshot.obligation_sources,obligation_lines:snapshot.obligation_lines,obligation_line_history:snapshot.obligation_line_history??[],obligation_revisions:snapshot.obligation_revisions??[],obligation_settlements:snapshot.obligation_settlements};
   const rest=Object.fromEntries(await Promise.all(DATA_TABLES.filter(table=>!Object.hasOwn(included,table)).map(async table=>[table,await data.read(table)])));
   return {...rest,...included,obligation_spend:lines,undated_obligation_lines:snapshot.undated_lines??[],accounting:transactionAccountingTotals(tx,lines,!command.from&&!command.to?snapshot.undated_lines??[]:[])};
 }
 case "summary":{
   const snapshot=await obligations.accounting();
   const inRange=(date:string)=>(!command.from||date>=command.from)&&(!command.to||date<=command.to);
   const tx=snapshot.transactions.filter(row=>inRange(row.transaction_date)),lines=snapshot.lines.filter(row=>inRange(row.spend_date));
   const [tags,links]=command.by==="tag"?await Promise.all([data.read("tags"),data.read("entity_tags")]):[[],[]];
   const rows=summarize(tx as unknown as DataRow[],command.by,tags,links,lines);
   const undated=!command.from&&!command.to?snapshot.undated_lines??[]:[];
   if(undated.length){const value=transactionAccountingTotals([],[],undated).obligationSpendOre;rows.push({key:"Undated obligations",incomeOre:0,expenseOre:value,netOre:-value,count:undated.length});}
   return {by:command.by,rows,undated_obligation_lines:snapshot.undated_lines??[],accounting:transactionAccountingTotals(tx,lines,!command.from&&!command.to?snapshot.undated_lines??[]:[])};
 }
 case "create":case "update":return {table:command.table,row:await data.write(command.table,command.payload,command.id)};
 case "remove":await data.remove(command.table,command.id);return {table:command.table,id:command.id};
 case "bank-status":return bank.status();
 case "bank-sync":return bank.sync();
 case "review-list":return {rows:await reconcile.reviewList(),categorisation:await bank.reviewList()};
 case "review-set":return bank.review(command.id,command.category,command.rule,"grok");
 case "rules-list":return {rows:await bank.rules()};
 case "rules-add":return bank.addRule(command.pattern,command.category,command.priority,"grok");
 case "suggestions-list":return {rows:await bank.suggestions()};
 case "suggestions-accept":return bank.accept(command.id,today);
 }
}
