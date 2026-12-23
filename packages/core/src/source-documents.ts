/** Raw source evidence. No email parser or accounting inference belongs in this module. */
export const DOCUMENT_PROVIDER = "outlook_email" as const;
export const DOCUMENT_CONFLICT = "Source document already exists with different content.";
export const DOCUMENT_INVALID = "Invalid source document.";
export const DOCUMENT_BATCH_CONFLICT = "Conflicting message IDs in import batch.";
export const DOCUMENT_FAILURE = "Document operation failed. Check permissions and migration.";
export const DOCUMENT_NOT_FOUND = "Source document not found.";
export const DOCUMENT_RANGE_ERROR = "Invalid document date range.";
export type SourceDocumentInput = {
  message_id:string; sender:string; received_at:string; subject?:string; body_html?:string|null; body_text?:string|null;
};
export type PreparedDocument = {
  provider_message_id:string; content_hash:string; sender:string; received_at:string; subject:string;
  body_html:string|null; body_text:string|null; ingested_by:"grok"|"user";
};
export type SourceDocument = PreparedDocument & {
  id:string; user_id:string; author_label?:string|null; provider:typeof DOCUMENT_PROVIDER; ingested_at:string; created_at:string; updated_at:string;
};
export type DocumentMetadata = Omit<SourceDocument,"body_html"|"body_text">;
export const DOCUMENT_METADATA_FIELDS = "author_label,id,user_id,provider,provider_message_id,content_hash,sender,received_at,subject,ingested_by,ingested_at,created_at,updated_at";
export type DocumentConflict = {message_id:string;id:string;content_hash:string};
export type DocumentImportResult = {results:(DocumentConflict & {inserted:boolean})[]};
export type DocumentImportOutcome = DocumentImportResult | {error:typeof DOCUMENT_CONFLICT;conflicts:DocumentConflict[]};
export class DocumentConflictError extends Error {
  constructor(public readonly conflicts:DocumentConflict[]){super(DOCUMENT_CONFLICT);}
}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const validString=(value:unknown,max:number):value is string=>typeof value==="string"&&value.trim().length>0&&value.length<=max&&!value.includes("\0");
export function requireMessageId(value:unknown):string {
  if(!validString(value,1024)||/[\u0000-\u001f\u007f]/u.test(value))throw new Error(DOCUMENT_INVALID);
  return value;
}
export function documentDate(value:string):boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value)&&!value.startsWith("0000")&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
export function validateDocumentRange(from:string|undefined,to:string|undefined,monthly=false):void {
  const valid=(value:string)=>documentDate(monthly?value+"-01":value);
  if((from!==undefined&&!valid(from))||(to!==undefined&&!valid(to))||(from!==undefined&&to!==undefined&&from>to))throw new Error(DOCUMENT_RANGE_ERROR);
}
function instant(value:unknown):string {
  if(typeof value!=="string"||! /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(value)||!documentDate(value.slice(0,10))||!Number.isFinite(Date.parse(value)))throw new Error(DOCUMENT_INVALID);
  const iso=new Date(value).toISOString();
  if(!documentDate(iso.slice(0,10)))throw new Error(DOCUMENT_INVALID);
  return iso;
}
export function canonicalDocumentBytes(document:Pick<PreparedDocument,"sender"|"received_at"|"subject"|"body_html"|"body_text">){
  return new TextEncoder().encode([document.sender,instant(document.received_at).replace(/\.\d{3}Z$/u,"Z"),document.subject,document.body_html||document.body_text||"",""].join("\n"));
}
export async function documentContentHash(document:Parameters<typeof canonicalDocumentBytes>[0]):Promise<string>{
  const bytes=await crypto.subtle.digest("SHA-256",canonicalDocumentBytes(document));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
/** Ignore caller-supplied owner, hash, provider and author. The owner JWT supplies ownership. */
export async function prepareSourceDocuments(input:unknown,author:"grok"|"user"="grok"):Promise<PreparedDocument[]> {
  const list=Array.isArray(input)?input:[input];
  if(!list.length||list.length>100)throw new Error(DOCUMENT_INVALID);
  const prepared:PreparedDocument[]=[];
  const hashes=new Map<string,string>();
  for(const entry of list){
    if(!object(entry)||!validString(entry.sender,320))throw new Error(DOCUMENT_INVALID);
    const messageId=requireMessageId(entry.message_id);
    const subject=entry.subject===undefined?"":entry.subject;
    const html=entry.body_html??null,plain=entry.body_text??null;
    if(typeof subject!=="string"||subject.length>2000||subject.includes("\0")||
      (html!==null&&(typeof html!=="string"||html.includes("\0")))||(plain!==null&&(typeof plain!=="string"||plain.includes("\0")))||
      (!html&&!plain))throw new Error(DOCUMENT_INVALID);
    const fields={provider_message_id:messageId,sender:entry.sender,received_at:instant(entry.received_at),subject,body_html:html,body_text:plain,ingested_by:author};
    const content_hash=await documentContentHash(fields);
    if(hashes.has(messageId)&&hashes.get(messageId)!==content_hash)throw new Error(DOCUMENT_BATCH_CONFLICT);
    hashes.set(messageId,content_hash);
    prepared.push({...fields,content_hash});
  }
  return prepared;
}
export function stockholmDocumentDate(value:Date):string {
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(value);
  const part=(type:string)=>parts.find(p=>p.type===type)?.value??"";
  return part("year").padStart(4,"0")+"-"+part("month")+"-"+part("day");
}
function moveMonth(month:string,delta:number):string {
  const n=Number(month.slice(0,4))*12+Number(month.slice(5,7))-1+delta;
  const year=Math.floor(n/12);
  if(year<1||year>9999)throw new Error(DOCUMENT_RANGE_ERROR);
  return String(year).padStart(4,"0")+"-"+String(n%12+1).padStart(2,"0");
}
export function klarnaSeInvoicePeriodContaining(date:string){
  if(!documentDate(date))throw new Error(DOCUMENT_RANGE_ERROR);
  const month=date.slice(0,7);
  const startMonth=date.slice(8)>="15"?month:moveMonth(month,-1);
  return {period_start:startMonth+"-15",period_end:moveMonth(startMonth,1)+"-14"};
}
/** Bounds are bill months (the month containing the 14th closing date). */
export function klarnaSeInvoicePeriodsBetween(from:string,to:string,today:string){
  validateDocumentRange(from,to,true);
  if(!documentDate(today))throw new Error(DOCUMENT_RANGE_ERROR);
  const periods:{period_start:string;period_end:string;status:"missing"}[]=[];
  for(let month=from;month<=to;){
    const end=month+"-14";
    if(end>=today)break;
    periods.push({...klarnaSeInvoicePeriodContaining(end),status:"missing"});
    if(month===to)break;
    month=moveMonth(month,1);
  }
  return periods;
}
export type CompletenessPayment = {id:string;bank_account_id?:string|null;direction:string;amount_ore:number;transaction_date:string;description:string;counterparty?:string|null;raw_description?:string|null;accounting_role?:string|null};
export type CompletenessAccount = {id:string;connection_id:string};
export type CompletenessConnection = {id:string;aspsp_name:string;aspsp_country:string};
export type DocumentGapReview={item_key:string;type:"missing_klarna_invoice"|"klarna_possible_settlement"|"uninterpreted_source_document"|"klarna_refund_unmodelled"|"unmatched_klarna_payment";transaction_ids:string[];question:string;suggestion:Record<string,string>;blocking:boolean};
export type CompletenessObligations={
 obligations:readonly {id:string;kind:string;status:string;period_start:string|null;period_end:string|null;total_ore:number}[];
 sources:readonly {obligation_id:string;source_document_id:string}[];
 settlements:readonly {obligation_id:string;transaction_id:string;amount_ore:number}[];
 undated_lines?:readonly {id:string;obligation_id:string;amount_ore:number}[];
 resolutions?:readonly {period_start:string;period_end:string;resolution:string}[];
};
export type CompletenessDocument=Pick<DocumentMetadata,"id"|"provider_message_id"|"content_hash"|"sender"|"subject"|"received_at">;
export function buildDocumentCompleteness(documents:readonly CompletenessDocument[],transactions:readonly CompletenessPayment[],accounts:readonly CompletenessAccount[],connections:readonly CompletenessConnection[],today:string,range:{from?:string;to?:string}={},structured?:CompletenessObligations){
  validateDocumentRange(range.from,range.to,true);
  if(!documentDate(today))throw new Error(DOCUMENT_RANGE_ERROR);
  const normalize=(text:string)=>text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ");
  const hb=new Set(connections.filter(c=>c.aspsp_country==="SE"&&/\bhandelsbanken\b/u.test(normalize(c.aspsp_name))).map(c=>c.id));
  const hbAccounts=new Set(accounts.filter(a=>hb.has(a.connection_id)).map(a=>a.id));
  const primary:CompletenessPayment[]=[],possible:CompletenessPayment[]=[],refunds:CompletenessPayment[]=[];
  const settledIds=new Set(structured?.settlements.map(s=>s.transaction_id)??[]);
  const evidenceDates:string[]=[];
  for(const row of transactions){
    if(!hbAccounts.has(row.bank_account_id??""))continue;
    const text=normalize([row.counterparty,row.description,row.raw_description].filter(Boolean).join(" "));
    const primaryMatch=/\bklarna\b/u.test(text),possibleMatch=/\bk\*/u.test(text);
    if(row.direction==="expense"&&(primaryMatch||possibleMatch))evidenceDates.push(row.transaction_date);
    if(settledIds.has(row.id)||row.accounting_role==="settlement")continue;
    if(row.direction!=="expense"){if(structured&&row.direction==="income"&&primaryMatch)refunds.push(row);continue;}
    if(/\bklarna\b/u.test(text))primary.push(row);
    else if(/\bk\*/u.test(text))possible.push(row);
  }
  const earliest=["2026-08-01",today,...documents.map(d=>stockholmDocumentDate(new Date(d.received_at))),...evidenceDates].sort()[0]!;
  const from=range.from??earliest.slice(0,7),to=range.to??today.slice(0,7);
  validateDocumentRange(from,to,true);
  const inRange=(row:CompletenessPayment)=>row.transaction_date.slice(0,7)>=from&&row.transaction_date.slice(0,7)<=to;
  // Explicit projection: no raw document bodies or unrelated database fields in the report.
  const ingested=documents.map(d=>({id:d.id,message_id:d.provider_message_id,provider_message_id:d.provider_message_id,content_hash:d.content_hash,sender:d.sender,subject:d.subject,received_at:d.received_at}));
  const payment=(row:CompletenessPayment)=>({id:row.id,transaction_date:row.transaction_date,amount_ore:row.amount_ore,description:row.description,counterparty:row.counterparty??null});
  const invoices=structured?.obligations.filter(o=>o.kind==="klarna_monthly_invoice")??[];
  const latestPeriod=invoices.map(o=>o.period_end??"").sort().at(-1)??"";
  const cutoff=latestPeriod>=today?new Date(Date.parse(latestPeriod+"T00:00:00Z")+86400000).toISOString().slice(0,10):today;
  const resolutions=structured?.resolutions??[];
  const periods=klarnaSeInvoicePeriodsBetween(from,to,cutoff).map(p=>{
    const invoice=invoices.find(o=>o.period_start===p.period_start&&o.period_end===p.period_end);
    if(invoice)return {...p,status:"present" as const,obligation_id:invoice.id};
    const confirmed=resolutions.find(r=>r.resolution==="no_invoice"&&r.period_start===p.period_start&&r.period_end===p.period_end);
    return confirmed?{...p,status:"confirmed_no_invoice" as const}:p;
  });
  const unexplained=primary.filter(inRange).map(payment),possibles=possible.filter(inRange).map(payment);
  const cited=new Map(structured?.sources.map(s=>[s.source_document_id,s.obligation_id])??[]);
  const ignored=new Set(structured?.obligations.filter(o=>o.status==="ignored").map(o=>o.id)??[]);
  const uninterpreted=ingested.filter(d=>!cited.has(d.id));
  const missing=periods.filter(p=>p.status==="missing");
  const open_obligations=(structured?.obligations??[]).filter(o=>o.status==="open"||o.status==="partial").map(o=>{const settled_ore=structured!.settlements.filter(s=>s.obligation_id===o.id).reduce((sum,s)=>sum+s.amount_ore,0);return {...o,settled_ore,remaining_ore:o.total_ore-settled_ore};});
  const reviews:DocumentGapReview[]=[
    ...missing.map(p=>({item_key:"missing_klarna_invoice:"+p.period_start+":"+p.period_end,type:"missing_klarna_invoice" as const,transaction_ids:[],question:"Closed Klarna invoice period has no recorded obligation. Verify the source evidence.",suggestion:{period_start:p.period_start,period_end:p.period_end},blocking:true})),
    ...(structured?uninterpreted.map(d=>({item_key:"uninterpreted:"+d.provider_message_id,type:"uninterpreted_source_document" as const,transaction_ids:[],question:"Source document has no interpretation yet.",suggestion:{source_document_id:d.id},blocking:false})):[]),
    ...(structured?unexplained.map(p=>({item_key:"unmatched_klarna_payment:"+p.id,type:"unmatched_klarna_payment" as const,transaction_ids:[p.id],question:"Klarna payment has no obligation settlement. Verify source evidence.",suggestion:{transaction_id:p.id},blocking:true})):[]),
    ...refunds.filter(inRange).map(p=>({item_key:"klarna_refund_unmodelled:"+p.id,type:"klarna_refund_unmodelled" as const,transaction_ids:[p.id],question:"Possible Klarna bank refund. Income-direction settlements are not modelled yet.",suggestion:{transaction_id:p.id},blocking:true})),
    ...possibles.map(p=>({item_key:"klarna_possible_settlement:"+p.id,type:"klarna_possible_settlement" as const,transaction_ids:[p.id],question:"Possible Klarna instalment payment. Verify the source before assigning a settlement.",suggestion:{transaction_id:p.id},blocking:false})),
  ];
  const undated_lines=(structured?.undated_lines??[]).map(l=>({id:l.id,obligation_id:l.obligation_id,amount_ore:l.amount_ore}));
  return {report:{undated_obligation_lines:undated_lines,undated_obligation_line_count:undated_lines.length,phase:structured?"obligations" as const:"raw_ingest" as const,from,to,ingested_message_ids:ingested.map(d=>d.provider_message_id),ingested_documents:ingested,expected_invoice_periods:periods,unexplained_bank_payments:unexplained,possible_klarna_settlements:possibles,uninterpreted_documents:uninterpreted,open_obligations,counts:{undated_obligation_lines:undated_lines.length,ingested:ingested.length,interpreted:ingested.filter(d=>cited.has(d.id)&&!ignored.has(cited.get(d.id)!)).length,ignored:ingested.filter(d=>ignored.has(cited.get(d.id)??"")).length,uninterpreted:uninterpreted.length,missing_periods:missing.length,unexplained_primary_payments:unexplained.length,possible_klarna_payments:possibles.length}},reviews};
}
