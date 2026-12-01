import { loadObligationAccounting } from "./obligation-repository";
import type { MoneyMonkeysClient } from "./supabase";
import type { BankAccount, BankConnection, Json, ReviewItem, Transaction, TransactionLink } from "./database";
import { createDataAccess, requireId } from "./data-access";
import { buildReconciliationPlan, reconciliationReport, type AccountingRole, type LinkKind, type ReconciliationPlan, type ReviewDraft } from "./reconciliation";
import { recurringSuggestions } from "./bank";

export type ReconciliationDecision = {
  action:"confirm"|"reject"|"relink"|"create"; note:string; author:"grok"|"user";
  reviewId?:string; linkId?:string;
  draft?:{kind:LinkKind;source_ids:string[];target_ids:string[];mirror_ids?:string[]} | {role:Exclude<AccountingRole,"ignored_duplicate"|"settlement">;liability_account_id?:string|null};
};
export function createReconciliationRepository(client:MoneyMonkeysClient,userId:string) {
  const data=createDataAccess(client,userId);
  async function load() {
    const [accounting,accounts,connections,links,reviews]=await Promise.all([
      loadObligationAccounting(client),data.read("bank_accounts"),data.read("bank_connections"),data.read("transaction_links"),data.read("review_items"),
    ]);
    return {transactions:accounting.transactions,obligationLines:accounting.lines,accounts:accounts as unknown as BankAccount[],
      connections:connections as unknown as BankConnection[],links:links as unknown as TransactionLink[],reviews:reviews as unknown as ReviewItem[]};
  }
  async function plan(today:string):Promise<ReconciliationPlan> {
    const snapshot=await load();
    const result=buildReconciliationPlan(snapshot.transactions,snapshot.accounts,snapshot.connections,snapshot.links);
    const [subscriptions,income]=await Promise.all([data.read("subscriptions"),data.read("income_sources")]);
    const covered=new Set([...result.pending_ids,...result.links.flatMap(l=>[...l.target_ids,...l.mirror_ids])]);
    const candidates=recurringSuggestions(snapshot.transactions.filter(row=>!covered.has(row.id)&&!row.reconciliation_pending&&(!row.accounting_role||["spend","income"].includes(row.accounting_role))),today);
    for(const idea of candidates){
      const existing=idea.kind==="income"?income:subscriptions;
      if(existing.some(row=>String(row.name).trim().toLowerCase()===idea.name.trim().toLowerCase()))continue;
      const review:ReviewDraft={item_key:"new_recurring:"+idea.id,type:"new_recurring",transaction_ids:idea.evidence,question:"Does this recurring pattern represent a real commitment or expected income?",suggestion:idea,blocking:false};
      result.reviews.push(review);
    }
    return result;
  }
  async function run(today:string,dryRun=false){
    const proposal=await plan(today);
    if(dryRun)return {dryRun:true,plan:proposal};
    const {data:result,error}=await client.rpc("reconcile_apply_plan",{p_user_id:userId,p_plan:proposal as unknown as Json});
    if(error)throw new Error("Reconciliation changed or could not be saved. Refresh and retry.");
    return {dryRun:false,result,plan:proposal};
  }
  async function decide(input:ReconciliationDecision) {
    if(!input.note.trim()||input.note.length>2000)throw new Error("A reconciliation note is required (1–2000 characters).");
    if(input.reviewId)requireId(input.reviewId);
    if(input.linkId)requireId(input.linkId);
    if(input.draft&&"kind" in input.draft)for(const id of [...input.draft.source_ids,...input.draft.target_ids,...(input.draft.mirror_ids??[])])requireId(id);
    const {data:result,error}=await client.rpc("reconcile_decide",{p_user_id:userId,p_action:input.action,p_author:input.author,p_note:input.note.trim(),
      p_review_id:input.reviewId??null,p_link_id:input.linkId??null,p_draft:(input.draft??null) as unknown as Json});
    if(error)throw new Error("Reconciliation decision could not be saved. Check members, amounts and current status.");
    return result;
  }
  async function reviewList(){return await data.read("review_items",{where:[{field:"status",op:"eq",value:"open"}]}) as unknown as ReviewItem[];}
  async function show(id:string){
    const snapshot=await load();
    const review=snapshot.reviews.find(row=>row.id===requireId(id));
    if(!review)throw new Error("Review item not found.");
    return {review,transactions:snapshot.transactions.filter(row=>review.transaction_ids.includes(row.id)),link:snapshot.links.find(row=>row.id===review.link_id)??null};
  }
  async function report(month:string){
    const snapshot=await load();
    const result=reconciliationReport(snapshot.transactions,snapshot.accounts,snapshot.connections,month,snapshot.obligationLines);
    const open=snapshot.reviews.filter(row=>row.status==="open");
    const importGaps=snapshot.reviews.filter(row=>row.type==="import_gap"&&row.status!=="resolved").length;
    const incompleteConnections=snapshot.connections.filter(c=>!c.disconnected_at&&(c.status!=="active"||!c.last_synced_at||!!c.last_error||Date.parse(c.valid_until)<=Date.now()));
    return {...result,openReviews:open.length,importGaps,incompleteConnections:incompleteConnections.map(c=>({id:c.id,name:c.aspsp_name,status:c.status,lastSyncedAt:c.last_synced_at})),issues:[...result.issues,...(incompleteConnections.length?["One or more bank connections have incomplete sync evidence or expired consent. Check Bank."]:[]),...(importGaps?["Unimported provider observations need statement verification."]:[]),...(open.some(row=>row.blocking)?["Blocking review items remain open."]:[])]};
  }
  return {load,plan,run,decide,reviewList,show,report,links:async()=>await data.read("transaction_links") as unknown as TransactionLink[]};
}
