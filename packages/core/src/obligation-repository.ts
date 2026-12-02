import type { MoneyMonkeysClient } from "./supabase";
import type { PlanningEvidence } from "./planning";
import type { Transaction } from "./database";
import { requireId } from "./data-access";
import { OBLIGATION_ERRORS, validateObligationUpsert, type Obligation, type ObligationKind, type ObligationStatus, type ObligationLine, type ObligationSource, type ObligationSettlement, type ObligationSpend, type ObligationRevision } from "./obligations";
const failure="Obligation operation failed. Check permissions and migration.";
export type ObligationAccountingSnapshot={
 transactions:Transaction[];lines:ObligationSpend[];undated_lines?: (Omit<ObligationSpend,"spend_date"|"date_basis">&{spend_date:null;date_basis:"undated"})[];
 planning_evidence?:Pick<PlanningEvidence,"documents"|"accounts"|"connections">;
 obligations:Obligation[];obligation_sources:ObligationSource[];obligation_lines:ObligationLine[];obligation_line_history:ObligationLine[];obligation_revisions:ObligationRevision[];obligation_settlements:ObligationSettlement[];
};
export async function loadObligationAccounting(client:MoneyMonkeysClient):Promise<ObligationAccountingSnapshot>{
 const {data,error}=await client.rpc("obligation_accounting_snapshot");
 if(error||!data)throw new Error(failure);
 return data as unknown as ObligationAccountingSnapshot;
}
export function createObligationRepository(client:MoneyMonkeysClient,userId:string){
 async function upsert(input:unknown,note:string,options:{replace?:boolean;expectedRevision?:number}={}){
   if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Invalid obligation.");
   const payload=validateObligationUpsert({...input,note,replace:options.replace??false,expected_revision:options.expectedRevision??null});
   const result=await client.functions.invoke<{id:string;status:ObligationStatus;total_ore:number;settled_ore:number;remaining_ore:number;revision:number;rounding_delta_ore:number}>("obligations-upsert",{body:payload});
   if(result.error||!result.data){
     let message:string=failure;
     try{
       const context=(result.error as {context?:unknown})?.context;
       if(context instanceof Response){
         const body=await context.clone().json() as {error?:unknown};
         if(typeof body.error==="string"&&([...OBLIGATION_ERRORS,"Authentication required."] as readonly string[]).includes(body.error))message=body.error;
       }
     }catch{/* never expose raw provider/SQL error */}
     throw new Error(message);
   }
   return result.data;
 }
 async function list(filters:{kind?:ObligationKind;status?:ObligationStatus}={}){
   const snapshot=await loadObligationAccounting(client);
   return {rows:snapshot.obligations.filter(row=>!filters.kind||row.kind===filters.kind).filter(row=>!filters.status||row.status===filters.status).map(row=>{
     const settled_ore=snapshot.obligation_settlements.filter(s=>s.obligation_id===row.id).reduce((sum,s)=>sum+s.amount_ore,0);
     return {...row,settled_ore,remaining_ore:row.total_ore-settled_ore};
   })};
 }
 async function show(id:string){
   const snapshot=await loadObligationAccounting(client),obligation=snapshot.obligations.find(row=>row.id===requireId(id).toLowerCase());
   if(!obligation)throw new Error("Obligation not found.");
   const sources=snapshot.obligation_sources.filter(row=>row.obligation_id===obligation.id);
   // Fetch only source metadata; never expose bodies via this command.
   const metadata=await Promise.all(sources.map(async row=>{
     const result=await client.from("source_documents").select("id,provider_message_id,content_hash,sender,subject,received_at").eq("user_id",userId).eq("id",row.source_document_id).single();
     if(result.error)throw new Error(failure);
     return {...row,document:result.data};
   }));
   const settlements=snapshot.obligation_settlements.filter(row=>row.obligation_id===obligation.id);
   const lines=snapshot.obligation_lines.filter(row=>row.obligation_id===obligation.id);
   const historical=(snapshot.obligation_line_history??[]).filter(row=>row.obligation_id===obligation.id);
   const revisions=(snapshot.obligation_revisions??[]).filter(row=>row.obligation_id===obligation.id).sort((a,b)=>a.revision-b.revision).map(row=>({...row,lines:[...lines,...historical].filter(line=>line.introduced_revision<=row.revision&&(line.superseded_revision===null||line.superseded_revision>row.revision))}));
   return {obligation,sources:metadata,lines,revision_history:revisions,superseded_lines:historical,settlements,transactions:snapshot.transactions.filter(row=>settlements.some(s=>s.transaction_id===row.id))};
 }
 return {upsert,list,show,accounting:()=>loadObligationAccounting(client)};
}
