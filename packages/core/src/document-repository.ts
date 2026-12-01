import { createDataAccess } from "./data-access";
import type { MoneyMonkeysClient } from "./supabase";
import { DOCUMENT_METADATA_FIELDS, DOCUMENT_FAILURE, DOCUMENT_INVALID, DOCUMENT_BATCH_CONFLICT, DOCUMENT_CONFLICT, DOCUMENT_NOT_FOUND, DOCUMENT_RANGE_ERROR, DocumentConflictError, requireMessageId, validateDocumentRange, stockholmDocumentDate, type DocumentMetadata, type SourceDocument, type DocumentImportResult, type DocumentConflict, type buildDocumentCompleteness } from "./source-documents";

const safeMessages=new Set([DOCUMENT_FAILURE,DOCUMENT_INVALID,DOCUMENT_BATCH_CONFLICT,DOCUMENT_NOT_FOUND,DOCUMENT_RANGE_ERROR,"Authentication required."]);
function conflict(value:unknown):value is DocumentConflict {
 if(!value||typeof value!=="object")return false;
 const row=value as Record<string,unknown>;
 return typeof row.message_id==="string"&&row.message_id.length<=1024&&typeof row.id==="string"&&/^[0-9a-f-]{36}$/iu.test(row.id)&&typeof row.content_hash==="string"&&/^[0-9a-f]{64}$/u.test(row.content_hash);
}
async function documentFunctionError(error:unknown):Promise<Error>{
 try{
   const context=(error as {context?:unknown})?.context;
   if(context instanceof Response){
     const payload:unknown=await context.clone().json();
     if(payload&&typeof payload==="object"){
       const value=payload as Record<string,unknown>;
       if(context.status===409&&value.error===DOCUMENT_CONFLICT&&Array.isArray(value.conflicts)&&value.conflicts.every(conflict)){
         return new DocumentConflictError(value.conflicts.map(row=>({message_id:row.message_id,id:row.id,content_hash:row.content_hash})));
       }
       if(typeof value.error==="string"&&safeMessages.has(value.error))return new Error(value.error);
     }
   }
 }catch{/* fixed fallback; never expose response body or transport errors */}
 return new Error(DOCUMENT_FAILURE);
}
export function createDocumentRepository(client:MoneyMonkeysClient,userId:string){
 async function invoke<T>(name:string,body:Record<string,unknown>){
   const result=await client.functions.invoke<T>(name,{body});
   if(result.error||result.data===null)throw await documentFunctionError(result.error);
   return result.data;
 }
 async function importDocuments(input:unknown){
   // Wrapping a single object in an array keeps supabase-js JSON serialization explicit.
   const result=await client.functions.invoke<DocumentImportResult>("documents-import",{body:JSON.stringify(Array.isArray(input)?input:[input]),headers:{"Content-Type":"application/json"}});
   if(result.error||result.data===null)throw await documentFunctionError(result.error);
   return result.data;
 }
 async function list(range:{from?:string;to?:string;uninterpreted?:boolean}={}){
   validateDocumentRange(range.from,range.to);
   const rows:DocumentMetadata[]=[];
   for(let offset=0;;offset+=200){
     const result=await client.from("source_documents").select(DOCUMENT_METADATA_FIELDS).eq("user_id",userId).eq("provider","outlook_email").order("received_at",{ascending:false}).order("id").range(offset,offset+199);
     if(result.error||!result.data)throw new Error(DOCUMENT_FAILURE);
     rows.push(...result.data as unknown as DocumentMetadata[]);
     if(result.data.length<200)break;
   }
   const cited=range.uninterpreted?new Set((await createDataAccess(client,userId).read("obligation_sources")).map(row=>row.source_document_id)):new Set();
   return {rows:rows.filter(row=>{const date=stockholmDocumentDate(new Date(row.received_at));return !cited.has(row.id)&&(!range.from||date>=range.from)&&(!range.to||date<=range.to);}),phase:"obligations" as const};
 }
 async function show(messageId:string,body=false){
   const result=await client.from("source_documents").select(body?"*":DOCUMENT_METADATA_FIELDS).eq("user_id",userId).eq("provider","outlook_email").eq("provider_message_id",requireMessageId(messageId)).maybeSingle();
   if(result.error)throw new Error(DOCUMENT_FAILURE);
   if(!result.data)throw new Error(DOCUMENT_NOT_FOUND);
   const row=result.data as unknown as SourceDocument;
   if(body)return row;
   // Explicit metadata projection protects the default show path even if a future query changes.
   const {body_html:_,body_text:__,...metadata}=row;
   return metadata;
 }
 async function completeness(range:{from?:string;to?:string}={}){
   validateDocumentRange(range.from,range.to,true);
   return invoke<ReturnType<typeof buildDocumentCompleteness>["report"]>("documents-completeness",range);
 }
 return {importDocuments,list,show,completeness};
}
