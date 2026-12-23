import { documentEndpoint, documentPages, documentCheck } from "../_shared/documents-auth.ts";
import { documentJson, DocumentHttpError } from "../_shared/document-endpoint.ts";
import { buildDocumentCompleteness, validateDocumentRange, stockholmDocumentDate, DOCUMENT_RANGE_ERROR, DOCUMENT_METADATA_FIELDS, type DocumentMetadata, type CompletenessPayment, type CompletenessAccount, type CompletenessConnection, type CompletenessObligations } from "../../../packages/core/src/source-documents.ts";

documentEndpoint(async({db,userId},body)=>{
  if(!body||typeof body!=="object"||Array.isArray(body))throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);
  const input=body as Record<string,unknown>,from=input.from,to=input.to;
  if((from!==undefined&&typeof from!=="string")||(to!==undefined&&typeof to!=="string"))throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);
  try{validateDocumentRange(from,to,true);}catch{throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);}
  const [documents,accounting,accounts,connections,primaryReviews,resolutions]=await Promise.all([
    documentPages<DocumentMetadata>(offset=>db.from("source_documents").select(DOCUMENT_METADATA_FIELDS).eq("user_id",userId).eq("provider","outlook_email").order("id").range(offset,offset+199)),
    db.rpc("obligation_accounting_snapshot"),
    documentPages<CompletenessAccount>(offset=>db.from("bank_accounts").select("id,connection_id").eq("user_id",userId).order("id").range(offset,offset+199)),
    documentPages<CompletenessConnection>(offset=>db.from("bank_connections").select("id,aspsp_name,aspsp_country").eq("user_id",userId).order("id").range(offset,offset+199)),
    documentPages<{transaction_ids:string[]}>(offset=>db.from("review_items").select("transaction_ids").eq("user_id",userId).eq("type","unmatched_klarna_payment").eq("status","open").order("id").range(offset,offset+199)),
    documentPages<{period_start:string;period_end:string;resolution:string}>(offset=>db.from("invoice_period_resolutions").select("period_start,period_end,resolution").eq("user_id",userId).order("id").range(offset,offset+199)),
  ]);
  const snapshot=documentCheck(accounting) as {transactions:CompletenessPayment[];obligations:CompletenessObligations["obligations"];obligation_sources:CompletenessObligations["sources"];obligation_settlements:CompletenessObligations["settlements"];undated_lines?:NonNullable<CompletenessObligations["undated_lines"]>};
  let plan;
  try{plan=buildDocumentCompleteness(documents,snapshot.transactions,accounts,connections,stockholmDocumentDate(new Date()),{...(from!==undefined?{from}:{}),...(to!==undefined?{to}:{})},{obligations:snapshot.obligations,sources:snapshot.obligation_sources,settlements:snapshot.obligation_settlements,undated_lines:snapshot.undated_lines??[],resolutions});}
  catch{throw new DocumentHttpError(400,DOCUMENT_RANGE_ERROR);}
  const alreadyPrimary=new Set(primaryReviews.flatMap(r=>r.transaction_ids));
  const reviews=plan.reviews.filter(r=>(r.type!=="klarna_possible_settlement"&&r.type!=="unmatched_klarna_payment")||!r.transaction_ids.some(id=>alreadyPrimary.has(id)));
  // SQL rechecks current evidence under the same owner lock before reopening a gap.
  for(let offset=0;offset<reviews.length;offset+=200)documentCheck(await db.rpc("refresh_obligation_reviews",{p_reviews:reviews.slice(offset,offset+200)}));
  return documentJson(plan.report);
});
