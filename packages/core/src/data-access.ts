import type { ObligationSpend } from "./obligations";
import type { MoneyMonkeysClient } from "./supabase";
import type { Database, Metadata } from "./database";
import { requireDate } from "./dates";
import { checkedAdd } from "./money";
import { economicAmounts, type ReconciliationTransaction } from "./reconciliation";

/** Explicit projections are the contract; no secrets, embedded relations or arbitrary SQL. */
const OWNED = ["id","user_id","created_at","updated_at"] as const;
const FIELDS = {
  transactions: ["author_label",...OWNED,"description","amount_ore","direction","transaction_date","category","notes","bill_id","occurrence_date","bank_account_id","external_id","booking_status","counterparty","raw_description","category_source","needs_review","metadata","accounting_role","accounting_role_source","reconciliation_pending","reconciliation_link_id","liability_account_id","liability_delta_ore"],
  bills: ["author_label",...OWNED,"title","amount_ore","due_date","recurrence","category","status","notes","metadata"],
  categories: ["author_label",...OWNED,"key","name","kind","metadata"],
  subscriptions: ["author_label",...OWNED,"name","amount_ore","billing_cycle","next_renewal","category","status","metadata"],
  debts: ["author_label",...OWNED,"creditor","original_amount_ore","remaining_balance_ore","instalment_amount_ore","due_day","notes","metadata","label","case_ref","evidence_ref","kind","status","remaining_principal_ore","remaining_fees_ore","remaining_interest_ore","plan_instalments_total","plan_frequency","interest_rate_bps","next_payment_state","next_payment_date","next_payment_ore","notice_expected_by","workspace_ref"],
  debt_payments: ["author_label",...OWNED,"debt_id","transaction_id","paid_on","amount_ore","applied_principal_ore","applied_fees_ore","applied_interest_ore","kind","note","created_by"],
  debt_items: ["author_label",...OWNED,"debt_id","kind","label","invoice_ref","amount_ore","due_date","bill_id","obligation_id","note"],
  income_sources: ["author_label",...OWNED,"name","amount_ore","pay_day","category","active","frequency","expected_date","uncertain","max_amount_ore","first_payment_on","metadata"],
  income_occurrence_overrides: ["author_label",...OWNED,"income_source_id","occurrence_month","occurrence_date","amount_ore","max_amount_ore","uncertain","skip","note","rationale","created_by"],
  invoice_period_resolutions: ["author_label",...OWNED,"period_start","period_end","resolution","rationale","evidence_note","created_by"],
  forecast_monthly_plans: ["author_label",...OWNED,"year_month","expected_in_ore","expected_out_ore","breakdown","note","rationale","created_by"],
  forecast_monthly_snapshots: ["author_label",...OWNED,"year_month","expected_in_ore","expected_out_ore","expected_net_ore","expected_start_balance_ore","expected_end_balance_ore","locked_at","note","rationale","created_by"],
  savings_goals: ["author_label",...OWNED,"name","kind","status","target_ore","saved_ore","priority","target_date","wanted_date","wanted_precision","monthly_share_ore","note","rationale","created_by"],
  monthly_budgets: ["author_label",...OWNED,"year_month","income_ore","rent_ore","fixed_bills_ore","debt_repayments_ore","family_repayments_ore","planned_savings_ore","everyday_budget_ore","note","rationale","created_by"],
  budget_category_targets: ["author_label",...OWNED,"year_month","category_key","target_ore","note","rationale","created_by"],
  current_balances: ["author_label","user_id","amount_ore","as_of","metadata","balance_source","bank_balance_at","bank_balance_stale"],
  bank_connections: [...OWNED,"provider","aspsp_name","aspsp_country","status","valid_until","last_synced_at","last_error","disconnected_at","consent_revision"],
  bank_accounts: [...OWNED,"connection_id","external_uid","name","iban_masked","currency","cash_account_type","active","include_balance","last_balance_ore","balance_at","reported_booked_balance_ore","booked_balance_at","merged_into_account_id","last_transaction_sync_at"],
  categorisation_rules: ["author_label",...OWNED,"match_pattern","category_id","priority","created_by"],
  transaction_links: ["author_label",...OWNED,"kind","source_ids","target_ids","mirror_ids","match_key","confidence","status","created_by","reason"],
  review_items: ["author_label",...OWNED,"item_key","type","transaction_ids","link_id","question","suggestion","blocking","status","resolution_notes","resolved_by"],
  spend_judgements:[...OWNED,"transaction_id","revision","classification","excluded_ore","obligation_id","rationale","author_label"],
  transfer_decisions:[...OWNED,"link_id","action","source_id","target_id","rationale","author_label"],
  forecast_assumptions: ["author_label",...OWNED,"assumption_id","revision","name","direction","expected_date","min_amount_ore","max_amount_ore","confidence","rationale","evidence_ref","source_document_id","invoice_period_end","review_date","expires_on","status","created_by"],
  accountant_changes: ["author_label",...OWNED,"entity_type","entity_id","before_data","after_data","rationale","evidence_ref","created_by"],
  obligations: ["author_label",...OWNED,"kind","status","period_start","period_end","charge_date","total_ore","currency","created_by","note","ignore_reason","revision","rounding_delta_ore","instalment_amount_ore"],
  obligation_revisions: ["author_label",...OWNED,"obligation_id","revision","mode","total_ore","rounding_delta_ore","note","evidence_document_id","source_document_ids","created_by","charge_date","instalment_amount_ore"],
  obligation_sources: ["author_label",...OWNED,"obligation_id","source_document_id","role"],
  obligation_lines: ["author_label",...OWNED,"obligation_id","kind","merchant","amount_ore","order_date","order_ref","note","introduced_revision","superseded_revision"],
  obligation_settlements: ["author_label",...OWNED,"obligation_id","transaction_id","amount_ore","kind","created_by","note"],
  tags: ["author_label",...OWNED,"name"], entity_tags: ["author_label",...OWNED,"tag_id","entity_type","entity_id"],
  notes: ["author_label",...OWNED,"entity_type","entity_id","body","author"],
  budgets: ["author_label",...OWNED,"category_id","tag_id","period","amount_ore","start_date","end_date"],
  goals: ["author_label",...OWNED,"name","target_ore","target_date","progress_source","progress_ore","tag_id","status"],
  plans: ["author_label",...OWNED,"title","period","body","payload","author","version"],
} as const satisfies Record<Exclude<keyof Database["public"]["Tables"], "source_documents">, readonly string[]>;
export type DataTable = keyof typeof FIELDS;
export const DATA_TABLES = Object.keys(FIELDS) as DataTable[];
export const PLANNING_TABLES = ["tags","entity_tags","notes","budgets","goals","plans"] as const;
export type PlanningTable = typeof PLANNING_TABLES[number];
export type DataRow = Record<string, unknown>;
export type Filter = { field:string; op:"eq"|"neq"|"gt"|"gte"|"lt"|"lte"|"is"; value:string };
export type ReadSpec = { where?:Filter[]; select?:string[]; order?:{field:string;ascending:boolean}; limit?:number };
const OPS = ["eq","neq","gt","gte","lt","lte","is"] as const;
export function dataTable(value:string):DataTable {
  if(!Object.hasOwn(FIELDS,value))throw new Error("Table is not allowed.");
  return value as DataTable;
}
function field(table:DataTable,value:string) {
  if(!(FIELDS[table] as readonly string[]).includes(value))throw new Error("Field is not allowed.");
  return value;
}
export function parseFilter(table:DataTable,value:string):Filter {
  const match=/^([a-z_]+)=([a-z]+):(.*)$/s.exec(value);
  if(!match||!OPS.includes(match[2] as Filter["op"])||match[3]!.length>4000)throw new Error("Invalid filter. Use field=op:value.");
  const op=match[2] as Filter["op"];
  if(op==="is"&&!["null","true","false"].includes(match[3]!))throw new Error("Invalid is filter.");
  return {field:field(table,match[1]!),op,value:match[3]!};
}
export function validateRead(table:DataTable,spec:ReadSpec) {
  const select=spec.select??[...FIELDS[table]];
  if(!select.length)throw new Error("Select at least one field.");
  select.forEach(value=>field(table,value));
  for(const filter of spec.where??[])parseFilter(table,filter.field+"="+filter.op+":"+filter.value);
  const order=spec.order??{field:table==="current_balances"?"user_id":"id",ascending:true};
  field(table,order.field);
  if(spec.limit!==undefined&&(!Number.isInteger(spec.limit)||spec.limit<1||spec.limit>1000))throw new Error("Limit must be 1–1000.");
  return {select:select.join(","),order};
}
const WRITABLE:Record<PlanningTable,readonly string[]> = {
 tags:["name"],entity_tags:["tag_id","entity_type","entity_id"],notes:["entity_type","entity_id","body","author"],
 budgets:["category_id","tag_id","period","amount_ore","start_date","end_date"],
 goals:["name","target_ore","target_date","progress_source","progress_ore","tag_id","status"],
 plans:["title","period","body","payload","author"],
};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function requireId(id:string) { if(!UUID.test(id))throw new Error("Invalid UUID."); return id; }
export function jsonObject(value:unknown):DataRow {
  if(typeof value!=="object"||value===null||Array.isArray(value)||JSON.stringify(value).length>100000)throw new Error("Expected a JSON object up to 100 KB.");
  return value as DataRow;
}
function checkField(key:string,value:unknown) {
  if(key.endsWith("_ore")) {
    if(typeof value!=="number"||!Number.isSafeInteger(value)||value<(key==="progress_ore"?0:1))throw new Error("Invalid integer öre amount.");
  } else if(key.endsWith("_id")) {
    if(value!==null)requireId(typeof value==="string"?value:"");
  } else if(key.endsWith("_date")) {
    if(value!==null)requireDate(typeof value==="string"?value:"");
  } else if(key==="payload"||key==="metadata") {
    if(key!=="metadata"||value!==null)jsonObject(value);
  } else if(key==="entity_type") {
    if(value!==null&&!["transactions","bills","subscriptions","debts","income_sources"].includes(String(value)))throw new Error("Invalid entity type.");
  } else if(key==="author") {
    if(value!=="user"&&value!=="grok")throw new Error("Invalid author.");
  } else if(key==="period") {
    if(typeof value!=="string"||!value.trim()||value.length>100)throw new Error("Invalid period.");
  } else if(key==="progress_source") {
    if(!["manual","balance","tag"].includes(String(value)))throw new Error("Invalid progress source.");
  } else if(key==="status") {
    if(!["active","completed","cancelled"].includes(String(value)))throw new Error("Invalid goal status.");
  } else if(typeof value!=="string"||value.length>(key==="body"?50000:key==="name"?100:500)||(key!=="body"&&!value.trim()))throw new Error("Invalid text value.");
}
export function validateWrite(table:DataTable,value:unknown,update:boolean):DataRow {
  const data=jsonObject(value);
  const allowed=(WRITABLE as Partial<Record<DataTable,readonly string[]>>)[table];
  const keys=Object.keys(data);
  if(!keys.length)throw new Error("No fields to write.");
  if(!allowed) {
    if(!update||!(FIELDS[table] as readonly string[]).includes("metadata")||keys.length!==1||keys[0]!=="metadata")throw new Error("Only metadata updates are allowed for this table.");
  } else if(keys.some(key=>!allowed.includes(key)))throw new Error("Field is not writable.");
  for(const [key,val] of Object.entries(data))checkField(key,val);
  if(table==="budgets"&&data.period!==undefined&&!["month","week","custom"].includes(String(data.period)))throw new Error("Invalid budget period.");
  return data;
}

/** Narrow structural boundary for dynamic PostgREST columns; validated by the allowlists above. */
type Reply={data:unknown;error:unknown};
interface Query extends PromiseLike<Reply> {
 select(columns:string):Query; eq(field:string,value:unknown):Query; filter(field:string,op:string,value:unknown):Query;
 order(field:string,options:{ascending:boolean}):Query; range(from:number,to:number):Query;
 insert(data:DataRow):Query; update(data:DataRow):Query; delete():Query;
}
function rows(reply:Reply):DataRow[] {
 if(reply.error||!Array.isArray(reply.data))throw new Error("Data operation failed. Check permissions, values and migration.");
 return reply.data as DataRow[];
}
export function createDataAccess(client:MoneyMonkeysClient,userId:string) {
 const from=(table:DataTable)=>client.from(table) as unknown as Query;
 async function read(table:DataTable,spec:ReadSpec={}):Promise<DataRow[]> {
   const valid=validateRead(table,spec);
   const result:DataRow[]=[];
   for(let offset=0;;offset+=200) {
     let query=from(table).select(valid.select).eq("user_id",userId);
     if(table==="obligation_lines"&&!spec.where?.some(f=>f.field==="superseded_revision"))query=query.filter("superseded_revision","is",null);
     for(const filter of spec.where??[])query=query.filter(filter.field,filter.op,filter.value);
     query=query.order(valid.order.field,{ascending:valid.order.ascending});
     if(table!=="current_balances"&&valid.order.field!=="id")query=query.order("id",{ascending:true});
     const count=Math.min(200,(spec.limit??Infinity)-offset);
     if(count<=0)return result;
     const page=rows(await query.range(offset,offset+count-1));
     result.push(...page);
     if(page.length<count||result.length===spec.limit)return result;
   }
 }
 async function write(table:DataTable,data:unknown,id?:string) {
   const payload=validateWrite(table,data,id!==undefined);
   const key=table==="current_balances"?"user_id":"id";
   if(id!==undefined)requireId(id);
   const query=id===undefined?from(table).insert({...payload,user_id:userId}):from(table).update(payload).eq("user_id",userId).eq(key,id);
   const result=rows(await query.select(FIELDS[table].join(",")));
   if(result.length!==1)throw new Error("Record not found.");
   return result[0]!;
 }
 async function remove(table:"tags"|"entity_tags"|"notes",id:string) {
   if(!["tags","entity_tags","notes"].includes(table))throw new Error("Deletion is not allowed.");
   const result=rows(await from(table).delete().eq("user_id",userId).eq("id",requireId(id)).select("id"));
   if(result.length!==1)throw new Error("Record not found.");
 }
 return {read,write,remove};
}
export type DataAccess=ReturnType<typeof createDataAccess>;
export function dateFilters(from?:string,to?:string):Filter[] {
 if(from)requireDate(from); if(to)requireDate(to);
 if(from&&to&&from>to)throw new Error("Invalid date range.");
 return [...(from?[{field:"transaction_date",op:"gte" as const,value:from}]:[]),...(to?[{field:"transaction_date",op:"lte" as const,value:to}]:[])];
}
export type SummaryBy="category"|"tag"|"counterparty"|"month";
export function summarize(rows:readonly DataRow[],by:SummaryBy,tags:readonly DataRow[]=[],links:readonly DataRow[]=[],obligationLines:readonly ObligationSpend[]=[]) {
 const totals=new Map<string,{key:string;incomeOre:number;expenseOre:number;netOre:number;count:number}>();
 const names=new Map(tags.map(row=>[row.id,String(row.name)]));
 const byEntity=new Map<unknown,Set<string>>();
 for(const link of links)if(link.entity_type==="transactions"&&names.has(link.tag_id)){
   const set=byEntity.get(link.entity_id)??new Set<string>();set.add(names.get(link.tag_id)!);byEntity.set(link.entity_id,set);
 }
 for(const row of rows) {
   const amounts=economicAmounts(row as unknown as ReconciliationTransaction);
   if(amounts.incomeOre===0&&amounts.expenseOre===0)continue;
   const keys=by==="tag"?[...(byEntity.get(row.id)??new Set(["Untagged"]))]:[String(by==="month"?String(row.transaction_date).slice(0,7):row[by]??"Unknown")];
   for(const key of keys){
     const total=totals.get(key)??{key,incomeOre:0,expenseOre:0,netOre:0,count:0};
     total.incomeOre=checkedAdd(total.incomeOre,amounts.incomeOre);total.expenseOre=checkedAdd(total.expenseOre,amounts.expenseOre);
     total.netOre=checkedAdd(total.incomeOre,-total.expenseOre);total.count++;totals.set(key,total);
   }
 }
 for(const line of obligationLines){
   const key=by==="month"?line.spend_date.slice(0,7):by==="counterparty"?line.merchant:by==="tag"?"Untagged":"other";
   const total=totals.get(key)??{key,incomeOre:0,expenseOre:0,netOre:0,count:0};
   total.expenseOre=checkedAdd(total.expenseOre,line.amount_ore);total.netOre=checkedAdd(total.incomeOre,-total.expenseOre);total.count++;totals.set(key,total);
 }
 return [...totals.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
export function metadataObject(value:unknown):Metadata { return jsonObject(value) as Metadata; }

export function editablePlanningData(table:PlanningTable,row:DataRow):DataRow {
 return Object.fromEntries(WRITABLE[table].filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
}
export function planningDraft(table:PlanningTable):DataRow {
 switch(table){
 case "tags":return {name:""};
 case "entity_tags":return {tag_id:"",entity_type:"transactions",entity_id:""};
 case "notes":return {body:"",author:"user",entity_type:null,entity_id:null};
 case "budgets":return {category_id:"",tag_id:null,period:"month",amount_ore:0,start_date:null,end_date:null};
 case "goals":return {name:"",target_ore:0,target_date:null,progress_source:"manual",progress_ore:0,tag_id:null,status:"active"};
 case "plans":return {title:"",period:"",body:"",payload:{},author:"user"};
 }
}
