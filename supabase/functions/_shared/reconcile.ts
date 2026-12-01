import { check, type Admin } from "./enable-banking.ts";
import { buildReconciliationPlan, planKlarnaCashReviewRepair, type CashPurchaseReview, type ReconciliationTransaction, type ReconciliationAccount, type ReconciliationConnection, type ExistingLink } from "../../../packages/core/src/reconciliation.ts";
import { recurringSuggestions } from "../../../packages/core/src/bank.ts";

async function all<T>(fetchPage:(offset:number)=>PromiseLike<{data:T[]|null;error:unknown}>):Promise<T[]> {
 const result:T[]=[];
 for(let offset=0;;offset+=200){
   const page=check(await fetchPage(offset))??[];
   result.push(...page);if(page.length<200)return result;
 }
}
export async function reconcileOwner(db:Admin,userId:string,today:string) {
 const [transactions,accounts,connections,links,subscriptions,income,reviews]=await Promise.all([
   all<ReconciliationTransaction>(offset=>db.from("transactions").select("*").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ReconciliationAccount>(offset=>db.from("bank_accounts").select("id,connection_id,name,currency,cash_account_type,reported_booked_balance_ore,booked_balance_at,active,merged_into_account_id").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ReconciliationConnection>(offset=>db.from("bank_connections").select("id,aspsp_name,aspsp_country").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<ExistingLink>(offset=>db.from("transaction_links").select("id,kind,source_ids,target_ids,mirror_ids,confidence,status,reason,match_key").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<{name:string}>(offset=>db.from("subscriptions").select("name").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<{name:string}>(offset=>db.from("income_sources").select("name").eq("user_id",userId).order("id").range(offset,offset+199)),
   all<CashPurchaseReview>(offset=>db.from("review_items").select("id,type,status,transaction_ids,blocking,link_id").eq("user_id",userId).eq("status","open").order("id").range(offset,offset+199)),
 ]);
 const repair=planKlarnaCashReviewRepair(transactions,accounts,connections,links,reviews);
 const clearIds=new Set(repair.clearPendingIds);
 const normalized=transactions.map(row=>clearIds.has(row.id)?{...row,reconciliation_pending:false}:row);
 const plan=buildReconciliationPlan(normalized,accounts,connections,links);
 const covered=new Set([...plan.pending_ids,...plan.links.flatMap(l=>[...l.target_ids,...l.mirror_ids])]);
 for(const idea of recurringSuggestions(normalized.filter(row=>!covered.has(row.id)&&!row.reconciliation_pending&&(!row.accounting_role||["spend","income"].includes(row.accounting_role))),today)){
   if((idea.kind==="income"?income:subscriptions).some(row=>row.name.trim().toLowerCase()===idea.name.trim().toLowerCase()))continue;
   plan.reviews.push({item_key:"new_recurring:"+idea.id,type:"new_recurring",transaction_ids:idea.evidence,question:"Does this recurring pattern represent a real commitment or expected income?",suggestion:idea,blocking:false});
 }
 const result=check(await db.rpc("reconcile_apply_plan",{p_user_id:userId,p_plan:plan}));
 // Clear only the legacy pending bit when it was solely caused by the obsolete purchase review.
 // Keep newly proposed matches and other blockers pending; never change a confirmed link or explicit role.
 const stillPending=new Set(plan.pending_ids);
 const accounted=new Set([...plan.roles.map(row=>row.id),...plan.links.filter(link=>link.status==="confirmed").flatMap(link=>[...link.source_ids,...link.target_ids,...link.mirror_ids])]);
 const retry=new Set<string>();
 for(const id of repair.clearPendingIds){
   if(stillPending.has(id)||accounted.has(id))continue;
   const row=transactions.find(tx=>tx.id===id)!;
   if(!row.updated_at){retry.add(id);continue;}
   // Check for a newly opened, unrelated blocker after applying the plan.
   const blockers=check(await db.from("review_items").select("id,type").eq("user_id",userId).eq("status","open").eq("blocking",true).contains("transaction_ids",[id]).neq("type","unmatched_klarna_purchase").limit(1))??[];
   if(blockers.length)continue;
   const saved=check(await db.from("transactions").update({reconciliation_pending:false}).eq("user_id",userId).eq("id",id).eq("updated_at",row.updated_at).eq("reconciliation_pending",true).is("accounting_role",null).is("accounting_role_source",null).is("reconciliation_link_id",null).is("liability_account_id",null).select("id"));
   // A concurrent edit should not cause us to silently erase the review. Retry on the next sync.
   if(saved?.length!==1)retry.add(id);
 }
 let obsoleteReviewsResolved=0;
 for(const review of repair.obsolete){
   if(review.transaction_ids.some(id=>retry.has(id)))continue;
   const resolution={status:"resolved",resolved_by:"auto",resolution_notes:"Not a purchase: ordinary Klarna payment/current-account movement."};
   const saved=check(await db.from("review_items").update(resolution)
     .eq("user_id",userId).eq("id",review.id).eq("type","unmatched_klarna_purchase").eq("status","open").select("id"));
   obsoleteReviewsResolved+=saved?.length??0;
   // The existing link trigger may have already resolved this item. Refine only its automatic note.
   if(!saved?.length){
     const linked=check(await db.from("review_items").update(resolution)
       .eq("user_id",userId).eq("id",review.id).eq("type","unmatched_klarna_purchase").eq("status","resolved").eq("resolved_by","auto").eq("resolution_notes","Confirmed link covers these entries.").select("id"));
     obsoleteReviewsResolved+=linked?.length??0;
   }
 }
 return {...(result??{}),obsoleteReviewsResolved};
}
