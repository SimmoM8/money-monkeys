import { DATA_TABLES, dataTable, parseFilter, validateRead, validateWrite, jsonObject, dateFilters, summarize, requireId,
 createDataAccess, createBankRepository, type MoneyMonkeysClient, type DataTable, type ReadSpec, type SummaryBy, type DataRow } from "@money-monkeys/core";

export type V2Command =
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
 "export [--from YYYY-MM-DD] [--to YYYY-MM-DD]",
 "query TABLE [--where field=op:value ...] [--select field,field] [--order field:asc|desc] [--limit N]",
 "summary --by category|tag|counterparty|month [--from DATE] [--to DATE]",
 "create TABLE --data JSON | update TABLE ID --data JSON | remove tags|entity_tags|notes ID",
 "bank status | bank sync | review list | review set UUID --category ID_OR_NAME [--rule]",
 "rules list | rules add --pattern TEXT --category ID_OR_NAME [--priority N]",
 "suggestions list | suggestions accept ID",
].join("\n");
function objectJson(text:string) {
 try{return jsonObject(JSON.parse(text));}catch{throw new Error("Invalid JSON object.");}
}
export function parseV2(argv:readonly string[]):V2Command|null {
 const args=argv.filter(x=>x!=="--json");
 const top=args.shift();
 if(!top||!["query","export","summary","create","update","remove","bank","review","rules","suggestions"].includes(top))return null;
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
 if(top==="bank"&&(action==="status"||action==="sync")){options([]);return {kind:action==="status"?"bank-status":"bank-sync"};}
 if(top==="review"&&action==="list"){options([]);return {kind:"review-list"};}
 if(top==="review"&&action==="set"){const id=requireId(take()),flags=options(["category","rule"],["rule"]);return {kind:"review-set",id,category:required(flags.get("category")),rule:flags.get("rule")==="true"};}
 if(top==="rules"&&action==="list"){options([]);return {kind:"rules-list"};}
 if(top==="rules"&&action==="add"){const flags=options(["pattern","category","priority"]);const raw=flags.get("priority")??"0";if(!/^-?\d+$/.test(raw))throw new Error("Invalid priority.");return {kind:"rules-add",pattern:required(flags.get("pattern")),category:required(flags.get("category")),priority:Number(raw)};}
 if(top==="suggestions"&&action==="list"){options([]);return {kind:"suggestions-list"};}
 if(top==="suggestions"&&action==="accept"){const id=take();options([]);return {kind:"suggestions-accept",id};}
 throw new Error("Unknown command.");
}
export async function executeV2(command:V2Command,client:MoneyMonkeysClient,userId:string,today:string):Promise<unknown>{
 const data=createDataAccess(client,userId),bank=createBankRepository(client,userId);
 switch(command.kind){
 case "query":return {table:command.table,rows:await data.read(command.table,command.spec)};
 case "export":return Object.fromEntries(await Promise.all(DATA_TABLES.map(async table=>[table,await data.read(table,table==="transactions"?{where:dateFilters(command.from,command.to)}:{})])));
 case "summary":{
   const tx=await data.read("transactions",{where:dateFilters(command.from,command.to)});
   const [tags,links]=command.by==="tag"?await Promise.all([data.read("tags"),data.read("entity_tags")]):[[],[]];
   return {by:command.by,rows:summarize(tx,command.by,tags,links)};
 }
 case "create":case "update":return {table:command.table,row:await data.write(command.table,command.payload,command.id)};
 case "remove":await data.remove(command.table,command.id);return {table:command.table,id:command.id};
 case "bank-status":return bank.status();
 case "bank-sync":return bank.sync();
 case "review-list":return {rows:await bank.reviewList()};
 case "review-set":return bank.review(command.id,command.category,command.rule,"grok");
 case "rules-list":return {rows:await bank.rules()};
 case "rules-add":return bank.addRule(command.pattern,command.category,command.priority,"grok");
 case "suggestions-list":return {rows:await bank.suggestions()};
 case "suggestions-accept":return bank.accept(command.id,today);
 }
}
