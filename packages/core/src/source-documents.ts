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
  id:string; user_id:string; provider:typeof DOCUMENT_PROVIDER; ingested_at:string; created_at:string; updated_at:string;
};
export type DocumentMetadata = Omit<SourceDocument,"body_html"|"body_text">;
export const DOCUMENT_METADATA_FIELDS = "id,user_id,provider,provider_message_id,content_hash,sender,received_at,subject,ingested_by,ingested_at,created_at,updated_at";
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
  if(typeof value!=="string"||! /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(value)||!documentDate(value.slice(0,10))||!Number.isFinite(Date.parse(value)))throw new Error(DOCUMENT_INVALID);
  const iso=new Date(value).toISOString();
  if(!documentDate(iso.slice(0,10)))throw new Error(DOCUMENT_INVALID);
  return iso;
}
export function canonicalDocumentBytes(document:Pick<PreparedDocument,"sender"|"received_at"|"subject"|"body_html"|"body_text">):Uint8Array {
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
export type DocumentGapReview={item_key:string;type:"missing_klarna_invoice"|"klarna_possible_settlement";transaction_ids:string[];question:string;suggestion:Record<string,string>;blocking:boolean};
export function buildDocumentCompleteness(documents:readonly DocumentMetadata[],transactions:readonly CompletenessPayment[],accounts:readonly CompletenessAccount[],connections:readonly CompletenessConnection[],today:string,range:{from?:string;to?:string}={}){
  validateDocumentRange(range.from,range.to,true);
  if(!documentDate(today))throw new Error(DOCUMENT_RANGE_ERROR);
  const normalize=(text:string)=>text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ");
  const hb=new Set(connections.filter(c=>c.aspsp_country==="SE"&&/\bhandelsbanken\b/u.test(normalize(c.aspsp_name))).map(c=>c.id));
  const hbAccounts=new Set(accounts.filter(a=>hb.has(a.connection_id)).map(a=>a.id));
  const primary:CompletenessPayment[]=[],possible:CompletenessPayment[]=[];
  for(const row of transactions){
    if(row.direction!=="expense"||!hbAccounts.has(row.bank_account_id??"")||row.accounting_role==="settlement")continue;
    const text=normalize([row.counterparty,row.description,row.raw_description].filter(Boolean).join(" "));
    if(/\bklarna\b/u.test(text))primary.push(row);
    else if(/\bk\*/u.test(text))possible.push(row);
  }
  const earliest=["2026-08-01",today,...documents.map(d=>stockholmDocumentDate(new Date(d.received_at))),...primary.map(p=>p.transaction_date),...possible.map(p=>p.transaction_date)].sort()[0]!;
  const from=range.from??earliest.slice(0,7),to=range.to??today.slice(0,7);
  validateDocumentRange(from,to,true);
  const inRange=(row:CompletenessPayment)=>row.transaction_date.slice(0,7)>=from&&row.transaction_date.slice(0,7)<=to;
  // Explicit projection: no raw document bodies or unrelated database fields in the report.
  const ingested=documents.map(d=>({id:d.id,message_id:d.provider_message_id,provider_message_id:d.provider_message_id,content_hash:d.content_hash,sender:d.sender,subject:d.subject,received_at:d.received_at}));
  const payment=(row:CompletenessPayment)=>({id:row.id,transaction_date:row.transaction_date,amount_ore:row.amount_ore,description:row.description,counterparty:row.counterparty??null});
  const periods=klarnaSeInvoicePeriodsBetween(from,to,today),unexplained=primary.filter(inRange).map(payment),possibles=possible.filter(inRange).map(payment);
  const reviews:DocumentGapReview[]=[
    ...periods.map(p=>({item_key:"missing_klarna_invoice:"+p.period_start+":"+p.period_end,type:"missing_klarna_invoice" as const,transaction_ids:[],question:"Closed Klarna invoice period has no recorded obligation. Verify source evidence when interpretation is available.",suggestion:{period_start:p.period_start,period_end:p.period_end},blocking:true})),
    ...possibles.map(p=>({item_key:"klarna_possible_settlement:"+p.id,type:"klarna_possible_settlement" as const,transaction_ids:[p.id],question:"Possible Klarna instalment payment. Verify the source before assigning a settlement.",suggestion:{transaction_id:p.id},blocking:false})),
  ];
  return {report:{phase:"raw_ingest" as const,from,to,ingested_message_ids:ingested.map(d=>d.provider_message_id),ingested_documents:ingested,expected_invoice_periods:periods,unexplained_bank_payments:unexplained,possible_klarna_settlements:possibles,counts:{ingested:ingested.length,missing_periods:periods.length,unexplained_primary_payments:unexplained.length,possible_klarna_payments:possibles.length}},reviews};
}
