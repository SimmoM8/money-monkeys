import { check, type Admin } from "./enable-banking.ts";
import { buildReconciliationPlan, type ReconciliationTransaction, type ReconciliationAccount, type ReconciliationConnection, type ExistingLink } from "../../../packages/core/src/reconciliation.ts";
import { recurringSuggestions } from "../../../packages/core/src/bank.ts";

async function all<T>(fetchPage:(offset:number)=>PromiseLike<{data:T[]|null;error:unknown}>):Promise<T[]> {
 const result:T[]=[];
 for(let offset=0;;offset+=200){
   const page=check(await fetchPage(offset))??[];
   result.push(...page);if(page.length<200)return result;
 }
}
export async function reconcileOwner(db:Admin,userId:string,today:string) {
 const [transactions,accounts,connections,links,subscriptions,income]=await Promise.all([
   all<ReconciliationTransaction>(offset=>db.from("transactions").select("*").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ReconciliationAccount>(offset=>db.from("bank_accounts").select("id,connection_id,name,currency,cash_account_type,reported_booked_balance_ore,booked_balance_at,active,merged_into_account_id").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ReconciliationConnection>(offset=>db.from("bank_connections").select("id,aspsp_name,aspsp_country").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ExistingLink>(offset=>db.from("transaction_links").select("id,kind,source_ids,target_ids,mirror_ids,confidence,status,reason,match_key").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<{name:string}>(offset=>db.from("subscriptions").select("name").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<{name:string}>(offset=>db.from("income_sources").select("name").eq("user_id",userId).order("id").range(offset,offset+199)),
 ]);
 const plan=buildReconciliationPlan(transactions,accounts,connections,links);
 const covered=new Set([...plan.pending_ids,...plan.links.flatMap(l=>[...l.target_ids,...l.mirror_ids])]);
 for(const idea of recurringSuggestions(transactions.filter(row=>!covered.has(row.id)&&!row.reconciliation_pending&&(!row.accounting_role||["spend","income"].includes(row.accounting_role))),today)){
   if((idea.kind==="income"?income:subscriptions).some(row=>row.name.trim().toLowerCase()===idea.name.trim().toLowerCase()))continue;
   plan.reviews.push({item_key:"new_recurring:"+idea.id,type:"new_recurring",transaction_ids:idea.evidence,question:"Does this recurring pattern represent a real commitment or expected income?",suggestion:idea,blocking:false});
 }
 return check(await db.rpc("reconcile_apply_plan",{p_user_id:userId,p_plan:plan}));
}
