import type { MoneyMonkeysClient } from "./supabase";
import type { BankConnection, BankAccount, CategorisationRule, Category, Transaction, Metadata } from "./database";
import { createDataAccess, requireId } from "./data-access";
import { normalizedParty, recurringSuggestions } from "./bank";
import { occurrenceInMonth, shiftMonth, swedenToday } from "./dates";
import { effectiveAccountingRole } from "./reconciliation";
import { createFinanceRepository } from "./finance-repository";
import { requireBankConsentUrl } from "./bank-consent";
import { bankFunctionErrorMessage } from "./bank-errors";

export type BankChoice={name:string;country:string;maximum_consent_validity:number;logo?:string};
export function createBankRepository(client:MoneyMonkeysClient,userId:string) {
 const data=createDataAccess(client,userId);
 async function invoke<T>(name:string,body:Record<string,unknown>={}) {
   const result=await client.functions.invoke<T>(name,{body});
   if(result.error || result.data === null) throw new Error(await bankFunctionErrorMessage(result.error) ?? "Bank function failed. Check configuration and connection status.");
   return result.data;
 }
 async function status() {
   const [connections,accounts]=await Promise.all([data.read("bank_connections"),data.read("bank_accounts")]);
   return {connections:connections as unknown as BankConnection[],accounts:accounts as unknown as BankAccount[]};
 }
 async function listBanks(){return (await invoke<{aspsps:BankChoice[]}>("bank-aspsps")).aspsps;}
 async function connect(name:string,defaultAuth=false){const result=await invoke<{url:string;validUntil:string}>("bank-connect",{name,...(defaultAuth?{defaultAuth:true}:{})});return {...result,url:requireBankConsentUrl(result.url)};}
 async function renew(connection:{id:string;aspsp_name:string},defaultAuth=false){const result=await invoke<{url:string;validUntil:string}>("bank-connect",{name:connection.aspsp_name,connectionId:requireId(connection.id),...(defaultAuth?{defaultAuth:true}:{})});return {...result,url:requireBankConsentUrl(result.url)};}
 async function disconnect(id:string){return invoke<{disconnected:boolean;providerClosed?:boolean;alreadyDisconnected?:boolean}>("bank-disconnect",{connectionId:requireId(id)});}
 async function sync(connectionId?:string){return invoke<{connections:{id:string;status:string;imported:number;skipped:number;error?:string}[];balanceUpdated:boolean;reconciliation?:{error?:string;linksInserted?:number;reviewsInserted?:number}}>("bank-sync",connectionId?{connectionId:requireId(connectionId)}:{});}
 async function includeAccount(id:string,include:boolean) {
   const {data:updated,error}=await client.from("bank_accounts").update({include_balance:include}).eq("user_id",userId).eq("id",requireId(id)).select("id");
   if(error||updated?.length!==1)throw new Error("Could not update balance selection.");
   const stale=await client.from("current_balances").update({bank_balance_stale:true}).eq("user_id",userId).eq("balance_source","bank");
   if(stale.error)throw new Error("Balance selection saved; sync again to refresh balance.");
 }
 async function reviewList(){return await data.read("transactions",{where:[{field:"needs_review",op:"eq",value:"true"}]}) as unknown as Transaction[];}
 async function categories(){return await data.read("categories") as unknown as Category[];}
 async function category(value:string){
   const rows=await categories();
   const exact=rows.find(row=>row.id===value||row.key===value);
   const names=rows.filter(row=>normalizedParty(row.name)===normalizedParty(value));
   const found=exact??(names.length===1?names[0]:undefined);
   if(!found)throw new Error("Category not found or ambiguous.");
   return found;
 }
 async function rules(){return await data.read("categorisation_rules") as unknown as CategorisationRule[];}
 async function addRule(pattern:string,value:string,priority=0,author:"grok"|"user"="user"){
   if(!pattern.trim()||pattern.length>500||!Number.isInteger(priority)||priority< -10000||priority>10000)throw new Error("Invalid rule.");
   const cat=await category(value);
   const {data:row,error}=await client.from("categorisation_rules").insert({user_id:userId,match_pattern:normalizedParty(pattern),category_id:cat.id,priority,created_by:author}).select("*").single();
   if(error||!row)throw new Error("Could not save rule.");
   return row;
 }
 async function review(id:string,value:string,saveRule:boolean,author:"grok"|"user"="user"){
   const tx=(await data.read("transactions",{where:[{field:"id",op:"eq",value:requireId(id)}],limit:1}))[0] as unknown as Transaction|undefined;
   if(!tx||(!tx.bank_account_id&&!tx.needs_review))throw new Error("Review item not found.");
   const cat=await category(value);
   if(saveRule&&!tx.counterparty?.trim())throw new Error("No counterparty to save as rule.");
   // Rule first: if it fails, do not claim categorisation succeeded. Rule creation and review are separate writes.
   if(saveRule){
     const pattern=normalizedParty(tx.counterparty!);
     const existing=(await rules()).find(row=>row.match_pattern===pattern);
     if(existing&&existing.category_id!==cat.id)throw new Error("Conflicting existing rule.");
     if(!existing)await addRule(pattern,cat.id,0,author);
   }
   const {data:updated,error}=await client.from("transactions").update({category:cat.key,category_source:author,needs_review:false})
     .eq("user_id",userId).eq("id",tx.id).eq("updated_at",tx.updated_at).select("id");
   if(error||updated?.length!==1)throw new Error("Review item changed. Refresh.");
   return {id:tx.id,category:cat.key};
 }
 async function suggestions(){
   const snapshot=await createFinanceRepository(client,userId).load();
   return recurringSuggestions(snapshot.transactions.filter(row=>["spend","income"].includes(effectiveAccountingRole(row))), swedenToday()).filter(s=>{
     const list=s.kind==="income"?snapshot.income:snapshot.subscriptions;
     return !list.some(row=>row.metadata?.bank_suggestion_id===s.id||normalizedParty(row.name)===normalizedParty(s.name));
   });
 }
 async function accept(id:string,today:string){
   const suggestion=(await suggestions()).find(s=>s.id===id);
   if(!suggestion)throw new Error("Suggestion no longer available.");
   const metadata:Metadata={bank_suggestion_id:suggestion.id,evidence:suggestion.evidence};
   if(suggestion.kind==="income"){
     const {data:row,error}=await client.from("income_sources").insert({user_id:userId,name:suggestion.name,amount_ore:suggestion.amountOre,pay_day:suggestion.day,category:suggestion.category,active:true,metadata}).select("id").single();
     if(error||!row)throw new Error("Could not accept suggestion.");
     return {id:row.id,kind:suggestion.kind};
   }
   let next=suggestion.nextDate;
   while(next<today){
     const month=shiftMonth(next.slice(0,7),suggestion.cycle==="monthly"?1:12);
     if(month===next.slice(0,7))throw new Error("Invalid renewal date.");
     next=occurrenceInMonth(suggestion.nextDate,month);
   }
   const {data:row,error}=await client.from("subscriptions").insert({user_id:userId,name:suggestion.name,amount_ore:suggestion.amountOre,billing_cycle:suggestion.cycle,next_renewal:next,category:suggestion.category,status:"active",metadata}).select("id").single();
   if(error||!row)throw new Error("Could not accept suggestion.");
   return {id:row.id,kind:suggestion.kind};
 }
 return {status,listBanks,connect,renew,disconnect,sync,includeAccount,reviewList,categories,rules,addRule,review,suggestions,accept};
}
