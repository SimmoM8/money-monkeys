import { documentEndpoint, documentPages, documentCheck } from "../_shared/documents-auth.ts";
import { documentJson, DocumentHttpError } from "../_shared/document-endpoint.ts";
import { buildDocumentCompleteness, validateDocumentRange, stockholmDocumentDate, DOCUMENT_RANGE_ERROR, DOCUMENT_METADATA_FIELDS, type DocumentMetadata, type CompletenessPayment, type CompletenessAccount, type CompletenessConnection } from "../../../packages/core/src/source-documents.ts";

documentEndpoint(async({db,userId},body)=>{
  if(!body||typeof body!=="object"||Array.isArray(body))throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);
  const input=body as Record<string,unknown>,from=input.from,to=input.to;
  if((from!==undefined&&typeof from!=="string")||(to!==undefined&&typeof to!=="string"))throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);
  try{validateDocumentRange(from,to,true);}catch{throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);}
  const [documents,transactions,accounts,connections,primaryReviews]=await Promise.all([
    documentPages<DocumentMetadata>(offset=>db.from("source_documents").select(DOCUMENT_METADATA_FIELDS).eq("user_id",userId).eq("provider","outlook_email").order("id").range(offset,offset+199)),
    documentPages<CompletenessPayment>(offset=>db.from("transactions").select("id,bank_account_id,direction,amount_ore,transaction_date,description,counterparty,raw_description,accounting_role").eq("user_id",userId).eq("direction","expense").order("id").range(offset,offset+199)),
    documentPages<CompletenessAccount>(offset=>db.from("bank_accounts").select("id,connection_id").eq("user_id",userId).order("id").range(offset,offset+199)),
    documentPages<CompletenessConnection>(offset=>db.from("bank_connections").select("id,aspsp_name,aspsp_country").eq("user_id",userId).order("id").range(offset,offset+199)),
    documentPages<{transaction_ids:string[]}>(offset=>db.from("review_items").select("transaction_ids").eq("user_id",userId).eq("type","unmatched_klarna_payment").eq("status","open").order("id").range(offset,offset+199)),
  ]);
  let plan;
  try{plan=buildDocumentCompleteness(documents,transactions,accounts,connections,stockholmDocumentDate(new Date()),{...(from!==undefined?{from}:{}),...(to!==undefined?{to}:{})});}
  catch{throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);}
  const alreadyPrimary=new Set(primaryReviews.flatMap(r=>r.transaction_ids));
  const reviews=plan.reviews.filter(r=>r.type!=="klarna_possible_settlement"||!r.transaction_ids.some(id=>alreadyPrimary.has(id)));
  // PR A has no obligation rows, so a closed missing invoice remains a real gap.
  // Preserve dismissed advisory K* candidates; they may have been verified as unrelated.
  for(let offset=0;offset<reviews.length;offset+=200){
    const batch=reviews.slice(offset,offset+200);
    documentCheck(await db.from("review_items").upsert(batch.map(r=>({...r,user_id:userId})),{onConflict:"user_id,item_key",ignoreDuplicates:true}));
    const missing=batch.filter(r=>r.type==="missing_klarna_invoice").map(r=>r.item_key);
    if(missing.length)documentCheck(await db.from("review_items").update({status:"open",resolved_by:null,resolution_notes:null}).eq("user_id",userId).eq("type","missing_klarna_invoice").in("item_key",missing).neq("status","open"));
  }
  return documentJson(plan.report);
});
