export const OBLIGATION_KINDS=["klarna_monthly_invoice","klarna_pay_now","klarna_payment_plan","ignore"] as const;
export const OBLIGATION_STATUSES=["open","partial","settled","ignored"] as const;
export type ObligationKind=typeof OBLIGATION_KINDS[number];
export type ObligationStatus=typeof OBLIGATION_STATUSES[number];
export type SourceRole="primary"|"amendment"|"settlement_notice"|"supporting";
export type LineKind="purchase"|"fee"|"discount"|"shipping"|"interest"|"other";
export type SettlementKind="klarna_direct_charge"|"klarna_invoice_payment"|"klarna_instalment";
export type ObligationAuthor="grok"|"user";
type Owned={id:string;user_id:string;created_at:string;updated_at:string};
export type Obligation=Owned & {kind:ObligationKind;status:ObligationStatus;period_start:string|null;period_end:string|null;charge_date:string|null;total_ore:number;currency:"SEK";created_by:ObligationAuthor;note:string;ignore_reason:string|null;revision:number;rounding_delta_ore:number;instalment_amount_ore?:number|null};
export type ObligationSource=Owned & {obligation_id:string;source_document_id:string;role:SourceRole};
export type ObligationLine=Owned & {obligation_id:string;kind:LineKind;merchant:string;amount_ore:number;order_date:string|null;order_ref:string|null;note:string;introduced_revision:number;superseded_revision:number|null};
export type ObligationRevision=Owned & {obligation_id:string;revision:number;mode:"baseline"|"initial"|"append"|"replace";total_ore:number;rounding_delta_ore:number;note:string;evidence_document_id:string;source_document_ids:string[];created_by:ObligationAuthor;charge_date?:string|null;instalment_amount_ore?:number|null};
export type ObligationSettlement=Owned & {obligation_id:string;transaction_id:string;amount_ore:number;kind:SettlementKind;created_by:ObligationAuthor;note:string};
export type ObligationInput=Omit<Obligation,keyof Owned|"revision"|"rounding_delta_ore"> & {
 obligation_id:string|null;
 replace:boolean;expected_revision:number|null;revision_source_message_id:string|null;
 sources:{message_id:string;role:SourceRole}[];
 lines:Pick<ObligationLine,"kind"|"merchant"|"amount_ore"|"order_date"|"order_ref"|"note">[];
 settlements:Pick<ObligationSettlement,"transaction_id"|"amount_ore"|"kind">[];
};
export const OBLIGATION_ERRORS=[
 "Invalid obligation.","Amounts must be integer öre.","Currency must be SEK.",
 "Source document not ingested.","Source document already used.","Line amounts must equal the obligation total.",
 "Settlement amount must equal the bank transaction amount.","Bank transaction not found.",
 "Settlement must be an expense.","Settlement totals do not match status.","Order reference already used.",
 "Invoice period already exists.","Invalid invoice period.","Bank transaction already settled.",
 "Exactly one primary source is required.","An ignore obligation cannot have lines, settlements or a total.",
 "Obligation not found.","Obligation note is required.","Existing sources, lines and settlements must be retained.",
 "Reverse the existing bank reconciliation link before settling.","Invalid settlement kind.",
 "Replacement requires an obligation ID and expected revision.","Invalid obligation revision.","Expected revision requires replacement mode.",
 "Replacement requires cited revision evidence.","Obligation revision changed. Reload and retry.",
 "Instalment schedule requires a payment plan, positive amount and next due date.",
 "Obligation operation failed. Check permissions and migration.",
] as const;
type ObligationError=typeof OBLIGATION_ERRORS[number];
const fail=(message:ObligationError):never=>{throw new Error(message);};
const object=(value:unknown):Record<string,unknown>=>{
 if(!value||typeof value!=="object"||Array.isArray(value))return fail("Invalid obligation.");
 return value as Record<string,unknown>;
};
const text=(value:unknown,max:number,empty=false):string=>{
 if(typeof value!=="string"||(!empty&&!value.trim())||value.length>max||value.includes("\0"))return fail("Invalid obligation.");
 return value;
};
const nullableText=(value:unknown,max:number):string|null=>value==null?null:text(value,max);
const uuid=(value:unknown):string=>{
 if(typeof value!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value))return fail("Invalid obligation.");
 return value.toLowerCase();
};
const date=(value:unknown):string|null=>{
 if(value==null)return null;
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/u.test(value)||value.startsWith("0000")||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)return fail("Invalid invoice period.");
 return value;
};
const choice=<T extends string>(value:unknown,choices:readonly T[]):T=>{
 if(typeof value!=="string"||!choices.includes(value as T))return fail("Invalid obligation.");
 return value as T;
};
function amount(value:unknown):number{
 if(typeof value==="string"&&/^-?\d+$/u.test(value))value=Number(value);
 if(typeof value!=="number"||!Number.isSafeInteger(value))return fail("Amounts must be integer öre.");
 return value;
}
const array=(value:unknown):unknown[]=>{
 if(!Array.isArray(value)||value.length>1000)return fail("Invalid obligation.");
 return value;
};
export function sumObligationAmounts(values:readonly number[]):number{
 const total=values.reduce((sum,value)=>sum+BigInt(amount(value)),0n);
 if(total>BigInt(Number.MAX_SAFE_INTEGER)||total< -BigInt(Number.MAX_SAFE_INTEGER))return fail("Amounts must be integer öre.");
 return Number(total);
}
export type ObligationValidationContext={
 documents:readonly {id:string;provider_message_id:string}[];
 obligations:readonly Pick<Obligation,"id"|"kind"|"period_start"|"period_end">[];
 sources:readonly Pick<ObligationSource,"obligation_id"|"source_document_id">[];
 lines:readonly Pick<ObligationLine,"obligation_id"|"order_ref">[];
 settlements:readonly Pick<ObligationSettlement,"obligation_id"|"transaction_id">[];
 transactions:readonly {id:string;direction:string;amount_ore:number;bank_account_id?:string|null;reconciliation_link_id?:string|null;liability_account_id?:string|null;bill_id?:string|null;accounting_role?:string|null}[];
};
/** Shape and arithmetic checks are portable; the atomic SQL RPC repeats these and the owned-state checks under lock. */
export function validateObligationUpsert(value:unknown,context?:ObligationValidationContext):ObligationInput{
 const input=object(value);
 const kind=choice(input.kind,OBLIGATION_KINDS),status=choice(input.status,OBLIGATION_STATUSES);
 const obligation_id=input.obligation_id==null?null:uuid(input.obligation_id);
 if(input.replace!==undefined&&typeof input.replace!=="boolean")fail("Invalid obligation.");
 const replace=input.replace===true;
 const expected_revision=input.expected_revision==null?null:amount(input.expected_revision);
 if(expected_revision!==null&&(expected_revision<1||expected_revision>2147483647))fail("Invalid obligation revision.");
 if(replace&&(!obligation_id||expected_revision===null))fail("Replacement requires an obligation ID and expected revision.");
 if(!replace&&expected_revision!==null)fail("Expected revision requires replacement mode.");
 const revision_source_message_id=nullableText(input.revision_source_message_id,1024);
 if(input.currency!==undefined&&input.currency!=="SEK")fail("Currency must be SEK.");
 const total_ore=amount(input.total_ore),period_start=date(input.period_start),period_end=date(input.period_end),charge_date=date(input.charge_date);
 const instalment_amount_ore=input.instalment_amount_ore===undefined?undefined:input.instalment_amount_ore===null?null:amount(input.instalment_amount_ore);
 if(instalment_amount_ore!=null&&(kind!=="klarna_payment_plan"||instalment_amount_ore<=0||charge_date===null))fail("Instalment schedule requires a payment plan, positive amount and next due date.");
 if((period_start&&period_end&&period_start>period_end)||(kind==="klarna_monthly_invoice"&&(!period_start||!period_end)))fail("Invalid invoice period.");
 if(typeof input.note!=="string"||!input.note.trim()||input.note.length>2000||input.note.includes("\0"))fail("Obligation note is required.");
 const note=text(input.note,2000),ignore_reason=nullableText(input.ignore_reason,2000);
 const sources=array(input.sources).map(raw=>{const row=object(raw);return {message_id:text(row.message_id,1024),role:choice(row.role,["primary","amendment","settlement_notice","supporting"] as const)};});
 if((replace&&!revision_source_message_id)||(revision_source_message_id!==null&&!sources.some(s=>s.message_id===revision_source_message_id)))fail("Replacement requires cited revision evidence.");
 if(!sources.length||new Set(sources.map(s=>s.message_id)).size!==sources.length)fail("Source document already used.");
 if(sources.filter(s=>s.role==="primary").length>1||kind!=="ignore"&&sources.filter(s=>s.role==="primary").length!==1)fail("Exactly one primary source is required.");
 const lines=array(input.lines).map(raw=>{
   const row=object(raw),kind=choice(row.kind,["purchase","fee","discount","shipping","interest","other"] as const),amount_ore=amount(row.amount_ore);
   if(kind==="discount"?amount_ore>0:kind!=="other"&&amount_ore<0)fail("Invalid obligation.");
   return {kind,merchant:text(row.merchant,200),amount_ore,order_date:date(row.order_date),order_ref:nullableText(row.order_ref,200),note:text(row.note??"",2000,true)};
 });
 const refs=lines.flatMap(l=>l.order_ref===null?[]:[l.order_ref]);
 if(new Set(refs).size!==refs.length)fail("Order reference already used.");
 const settlements=array(input.settlements).map(raw=>{
   const row=object(raw),amount_ore=amount(row.amount_ore);
   if(amount_ore<=0)fail("Settlement amount must equal the bank transaction amount.");
   return {transaction_id:uuid(row.transaction_id),amount_ore,kind:choice(row.kind,["klarna_direct_charge","klarna_invoice_payment","klarna_instalment"] as const)};
 });
 if(new Set(settlements.map(s=>s.transaction_id)).size!==settlements.length)fail("Bank transaction already settled.");
 if(kind==="ignore"){
   if(status!=="ignored"||!ignore_reason||total_ore!==0||lines.length||settlements.length)fail("An ignore obligation cannot have lines, settlements or a total.");
 }else{
   if(total_ore<=0||status==="ignored")fail("Invalid obligation.");
   const lineSum=sumObligationAmounts(lines.map(l=>l.amount_ore));
   if(lineSum<=0||Math.abs(lineSum-total_ore)>100)fail("Line amounts must equal the obligation total.");
   const settled=sumObligationAmounts(settlements.map(s=>s.amount_ore));
   if(!(status==="open"&&settled===0||status==="partial"&&settled>0&&settled<total_ore||status==="settled"&&settled===total_ore))fail("Settlement totals do not match status.");
 }
 if(context){
   if(obligation_id&&!context.obligations.some(o=>o.id===obligation_id))fail("Obligation not found.");
   for(const source of sources){
     const doc=context.documents.find(d=>d.provider_message_id===source.message_id);
     if(!doc)fail("Source document not ingested.");
     if(context.sources.some(s=>s.source_document_id===doc!.id&&s.obligation_id!==obligation_id))fail("Source document already used.");
   }
   if(context.lines.some(l=>l.order_ref!==null&&refs.includes(l.order_ref)&&l.obligation_id!==obligation_id))fail("Order reference already used.");
   if(kind==="klarna_monthly_invoice"&&context.obligations.some(o=>o.kind===kind&&o.period_start===period_start&&o.period_end===period_end&&o.id!==obligation_id))fail("Invoice period already exists.");
   for(const settlement of settlements){
     const tx=context.transactions.find(t=>t.id===settlement.transaction_id);
     if(!tx||!tx.bank_account_id)fail("Bank transaction not found.");
     if(tx!.amount_ore!==settlement.amount_ore)fail("Settlement amount must equal the bank transaction amount.");
     if(tx!.direction!=="expense")fail("Settlement must be an expense.");
     if(context.settlements.some(s=>s.transaction_id===settlement.transaction_id&&s.obligation_id!==obligation_id))fail("Bank transaction already settled.");
     if(tx!.reconciliation_link_id||tx!.liability_account_id||tx!.bill_id||tx!.accounting_role==="ignored_duplicate")fail("Reverse the existing bank reconciliation link before settling.");
   }
 }
 // Caller owner and author are deliberately ignored. The authenticated CLI is Grok.
 return {obligation_id,replace,expected_revision,revision_source_message_id,kind,status,period_start,period_end,charge_date,...(instalment_amount_ore!==undefined?{instalment_amount_ore}:{}),total_ore,currency:"SEK",created_by:"grok",note,ignore_reason,sources,lines,settlements};
}
/** Separate spend projection, never a synthetic bank transaction. SQL supplies the date fallback. */
export type ObligationSpend={id:string;obligation_id:string;merchant:string;amount_ore:number;spend_date:string;date_basis?:"order_date"|"non_settlement_source"};
export function obligationAccountingTotals(lines:readonly ObligationSpend[],from?:string,to?:string){
 const selected=lines.filter(line=>(!from||line.spend_date>=from)&&(!to||line.spend_date<=to));
 return {expenseOre:sumObligationAmounts(selected.map(l=>l.amount_ore)),count:selected.length};
}
