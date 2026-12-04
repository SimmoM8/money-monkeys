type ObligationSpend = {amount_ore:number;spend_date:string};
/** Portable reconciliation engine. A candidate is evidence, not proof; ambiguous groups never auto-confirm. */
export type SpendExclusionKind="loan_principal"|"debt_collector"|"klarna_invoice_mirror"|"klarna_unclassified"|"consumption";
export type AccountingRole = "spend" | "income" | "transfer" | "debt_repayment" | "refund" | "ignored_duplicate" | "settlement";
export type ReviewableAccountingRole=Exclude<AccountingRole,"ignored_duplicate"|"settlement">;
export type LinkKind = "klarna_direct_charge" | "klarna_invoice_payment" | "internal_transfer" | "duplicate";
export type LinkStatus = "suggested" | "confirmed" | "rejected";
export type ReconciliationTransaction = {
  updated_at?:string;
  economic_excluded_ore?:number; economic_exclusion_kind?:SpendExclusionKind|null; economic_judgement?:boolean; economic_obligation_id?:string|null;
  id:string; user_id:string; amount_ore:number; direction:"income"|"expense"; transaction_date:string;
  description:string; category:string; bank_account_id?:string|null; external_id?:string|null;
  counterparty?:string|null; raw_description?:string|null; bill_id?:string|null;
  metadata?:Record<string,unknown>|null; accounting_role?:AccountingRole|null;
  reconciliation_pending?:boolean; reconciliation_link_id?:string|null;
  liability_account_id?:string|null; liability_delta_ore?:number; accounting_role_source?:"auto"|"grok"|"user"|null;
};
export type ReconciliationAccount = {
  id:string; connection_id:string; name:string; currency:string; cash_account_type?:string|null; include_balance?:boolean; user_id?:string;
  reported_booked_balance_ore?:number|null; booked_balance_at?:string|null; active?:boolean; merged_into_account_id?:string|null;
};
export type ReconciliationConnection = {id:string;aspsp_name:string;aspsp_country:string};
export type LinkDraft = { kind:LinkKind; source_ids:string[]; target_ids:string[]; mirror_ids:string[]; confidence:number; status:LinkStatus; reason:string };
export type ExistingLink = LinkDraft & {id:string;match_key:string};
export type ReviewDraft = {item_key:string;type:string;transaction_ids:string[];question:string;suggestion:Record<string,unknown>;blocking:boolean;link_key?:string};
export type RoleDraft = {id:string;role:AccountingRole;liability_account_id:string|null;liability_delta_ore:number};
export type ReconciliationPlan = {links:(LinkDraft & {match_key:string})[];reviews:ReviewDraft[];roles:RoleDraft[];pending_ids:string[]};

const sum = (values:readonly number[]) => {
  const result=values.reduce((a,b)=>{
    if(!Number.isSafeInteger(b))throw new Error("Invalid monetary amount.");
    return a+BigInt(b);
  },0n);
  if(result>BigInt(Number.MAX_SAFE_INTEGER)||result< -BigInt(Number.MAX_SAFE_INTEGER))throw new Error("Amount exceeds the supported integer range.");
  return Number(result);
};
const norm = (value:string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ");
const text = (row:ReconciliationTransaction) => norm([row.counterparty,row.description,row.raw_description].filter(Boolean).join(" "));
const days = (a:string,b:string) => (Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/86400000;
const bankPattern = /\bklarna\b/u;
const invoicePattern = /\b(invoice|faktura|månadsfaktura|delbetalning|instalment|installment|repayment)\b/u;
const refundPattern = /\b(refund|return|återbetalning|retur)\b/u;
const transferPattern = /\b(own accounts?|internal transfer|egen överföring|egna konton|mellan egna konton)\b/u;
const directPattern = /\b(pay now|betala direkt|direktbetalning)\b/u;
const laterPattern = /\b(pay later|buy now pay later|betala senare|delbetalning|månadsfaktura|monthly invoice|bnpl)\b/u;
function mode(row:ReconciliationTransaction):"direct"|"invoice"|null {
  const explicit=row.metadata?.klarna_payment_mode;
  if(explicit==="direct"||explicit==="invoice")return explicit;
  const direct=directPattern.test(text(row)),later=laterPattern.test(text(row));
  return direct===later?null:direct?"direct":"invoice";
}
const memberIds=(link:LinkDraft)=>[...link.source_ids,...link.target_ids,...link.mirror_ids];
export function reconciliationKey(link:Pick<LinkDraft,"kind"|"source_ids"|"target_ids"|"mirror_ids">):string {
  return [link.kind,...[link.source_ids,link.target_ids,link.mirror_ids].map(ids=>[...ids].sort().join(","))].join(":");
}
type AccountingInput = Pick<ReconciliationTransaction,"direction"|"accounting_role"|"reconciliation_pending"> & Partial<Pick<ReconciliationTransaction,"bank_account_id"|"counterparty"|"description"|"raw_description"|"economic_excluded_ore"|"economic_exclusion_kind"|"economic_judgement">>;
export function effectiveAccountingRole(row:AccountingInput):AccountingRole|"unresolved" {
  if(row.accounting_role==="settlement")return "settlement";
  if(row.reconciliation_pending || (!row.accounting_role&&row.bank_account_id&&bankPattern.test(norm([row.counterparty,row.description,row.raw_description].filter(Boolean).join(" ")))))return "unresolved";
  return row.accounting_role??(row.direction==="income"?"income":"spend");
}
function trueRole(row:AccountingInput):AccountingRole|"unresolved" {
  const role=effectiveAccountingRole(row);
  if(row.economic_judgement&&(role==="unresolved"||!row.accounting_role))return row.direction==="income"?"income":"spend";
  return role;
}
export function economicAmounts(row:AccountingInput & Pick<ReconciliationTransaction,"amount_ore">) {
  const role=trueRole(row),excluded=row.economic_excluded_ore??0;
  if(!Number.isSafeInteger(excluded)||excluded<0||excluded>row.amount_ore)throw new Error("Invalid monetary amount.");
  const amount=row.amount_ore-excluded;
  return {incomeOre:role==="income"?amount:0,expenseOre:role==="spend"?amount:role==="refund"?-amount:0};
}
export function transactionAccountingTotals(rows:readonly ReconciliationTransaction[],lines:readonly ObligationSpend[]=[],undated:readonly {amount_ore:number}[]=[]) {
  const amount=(role:AccountingRole|"unresolved",direction?:"income"|"expense")=>sum(rows.filter(row=>effectiveAccountingRole(row)===role&&(!direction||row.direction===direction)).map(row=>row.amount_ore));
  const obligationSpendOre=sum([...lines,...undated].map(l=>l.amount_ore));
  const legacyIncomeOre=amount("income"),legacyExpenseOre=sum([amount("spend"),obligationSpendOre,-amount("refund")]);
  const values=rows.map(row=>economicAmounts(row));
  const incomeOre=sum(values.map(v=>v.incomeOre)),consumptionOre=sum(values.map(v=>v.expenseOre));
  const expenseOre=sum([consumptionOre,obligationSpendOre]);
  const refundOre=sum(rows.filter(row=>trueRole(row)==="refund").map(row=>row.amount_ore-(row.economic_excluded_ore??0)));
  const spendOre=sum([expenseOre,refundOre]);
  const excluded=(kind:SpendExclusionKind,direction?:"income"|"expense")=>sum(rows.filter(row=>row.economic_exclusion_kind===kind&&(!direction||row.direction===direction)&&!["settlement","transfer","ignored_duplicate","debt_repayment"].includes(effectiveAccountingRole(row))).map(row=>row.economic_excluded_ore??0));
  const loanPrincipalOre=excluded("loan_principal"),debtCollectorOre=excluded("debt_collector");
  const debtRepaymentsOre=sum([amount("debt_repayment"),loanPrincipalOre,debtCollectorOre]);
  const unresolved=rows.filter(row=>trueRole(row)==="unresolved"||row.economic_exclusion_kind==="klarna_unclassified");
  return {incomeOre,spendOre,refundOre,expenseOre,netOre:sum([incomeOre,-expenseOre]),trueSpendOre:expenseOre,trueIncomeOre:incomeOre,legacyExpenseOre,legacyIncomeOre,
    consumptionOre,transfersOre:amount("transfer","expense"),transferCreditsOre:amount("transfer","income"),
    debtRepaymentsOre,loanPrincipalOre,debtCollectorOre,settlementsOre:amount("settlement"),obligationSpendOre,ignoredDuplicateOre:amount("ignored_duplicate"),
    klarnaMirrorOre:excluded("klarna_invoice_mirror"),unclassifiedKlarnaDebitOre:excluded("klarna_unclassified","expense"),unclassifiedKlarnaCreditOre:excluded("klarna_unclassified","income"),
    undatedObligationSpendOre:sum(undated.map(l=>l.amount_ore)),undatedObligationLineCount:undated.length,
    unresolvedIncomeOre:sum(unresolved.filter(row=>row.direction==="income").map(row=>row.amount_ore)),unresolvedExpenseOre:sum(unresolved.filter(row=>row.direction==="expense").map(row=>row.amount_ore)),unresolvedCount:unresolved.length};
}
/** Read-only equal/opposite pair discovery. No pending flags, role changes or auto-confirmation. */
export function suggestTransfers(rows:readonly ReconciliationTransaction[],accounts:readonly ReconciliationAccount[],existing:readonly ExistingLink[]=[]){
  const owned=new Map(accounts.filter(a=>a.currency==="SEK"&&!a.merged_into_account_id).map(a=>[a.id,a]));
  const confirmed=new Set(existing.filter(l=>l.status==="confirmed").flatMap(memberIds));
  const rejected=new Set(existing.filter(l=>l.status==="rejected").map(reconciliationKey));
  const free=rows.filter(row=>row.bank_account_id&&owned.has(row.bank_account_id)&&(!owned.get(row.bank_account_id)?.user_id||owned.get(row.bank_account_id)?.user_id===row.user_id)&&!row.bill_id&&!row.reconciliation_link_id&&!confirmed.has(row.id)&&!row.economic_judgement&&row.accounting_role!=="settlement");
  const credits=new Map<string,ReconciliationTransaction[]>();
  for(const row of free.filter(r=>r.direction==="income")){
    const key=row.user_id+":"+row.amount_ore;
    const group=credits.get(key)??[];group.push(row);credits.set(key,group);
  }
  const candidates:({source_id:string;target_id:string;amount_ore:number;source_date:string;target_date:string;source_account_id:string;target_account_id:string;source_description:string;target_description:string;ambiguous:boolean})[]=[];
  for(const debit of free.filter(r=>r.direction==="expense"))for(const credit of credits.get(debit.user_id+":"+debit.amount_ore)??[]){
    if(debit.bank_account_id===credit.bank_account_id||Math.abs(days(debit.transaction_date,credit.transaction_date))>1)continue;
    if(rejected.has(reconciliationKey({kind:"internal_transfer",source_ids:[debit.id],target_ids:[credit.id],mirror_ids:[]})))continue;
    candidates.push({source_id:debit.id,target_id:credit.id,amount_ore:debit.amount_ore,source_date:debit.transaction_date,target_date:credit.transaction_date,source_account_id:debit.bank_account_id!,target_account_id:credit.bank_account_id!,source_description:debit.description,target_description:credit.description,ambiguous:false});
  }
  const counts=new Map<string,number>();
  for(const c of candidates)for(const id of [c.source_id,c.target_id])counts.set(id,(counts.get(id)??0)+1);
  return candidates.map(c=>({...c,ambiguous:(counts.get(c.source_id)??0)>1||(counts.get(c.target_id)??0)>1})).sort((a,b)=>a.source_date.localeCompare(b.source_date)||a.source_id.localeCompare(b.source_id)||a.target_id.localeCompare(b.target_id));
}
/** A provider name alone does not distinguish a payment account from purchase/credit history. */
export function isKlarnaCashAccount(aspspName:string, account:Pick<ReconciliationAccount,"name"|"cash_account_type">):boolean {
  if(!bankPattern.test(norm(aspspName)))return false;
  const type=account.cash_account_type?.trim().toUpperCase();
  if(type==="CACC"||type==="SVGS")return true;
  if(type)return false;
  return /\b(current account|payment account|checking account|savings account|betalkonto|transaktionskonto|lönekonto|sparkonto)\b/u.test(norm(account.name));
}
function provider(account:ReconciliationAccount|undefined,connections:readonly ReconciliationConnection[]) {
  return norm(connections.find(c=>c.id===account?.connection_id&&c.aspsp_country==="SE")?.aspsp_name??"");
}
/** Bounded subset search: never auto-confirm a truncated candidate search. */
function combinations<T>(rows:readonly T[],maxSize:number):T[][] {
  const out:T[][]=[];
  function walk(start:number,prefix:T[]) {
    if(prefix.length)out.push(prefix);
    if(prefix.length===maxSize)return;
    for(let i=start;i<rows.length;i++)walk(i+1,[...prefix,rows[i]!]);
  }
  walk(0,[]);return out;
}
export function buildReconciliationPlan(
  transactions:readonly ReconciliationTransaction[], accounts:readonly ReconciliationAccount[],
  connections:readonly ReconciliationConnection[], existing:readonly ExistingLink[]=[],
):ReconciliationPlan {
  const accountMap=new Map(accounts.filter(a=>a.currency==="SEK").map(a=>[a.id,a]));
  const isKlarna=(row:ReconciliationTransaction)=>bankPattern.test(provider(accountMap.get(row.bank_account_id??""),connections));
  const isKlarnaCash=(row:ReconciliationTransaction)=>{
    const account=accountMap.get(row.bank_account_id??"");
    return !!account&&isKlarnaCashAccount(provider(account,connections),account);
  };
  const isKlarnaPurchase=(row:ReconciliationTransaction)=>isKlarna(row)&&!isKlarnaCash(row);
  const isHB=(row:ReconciliationTransaction)=>/\bhandelsbanken\b/u.test(provider(accountMap.get(row.bank_account_id??""),connections));
  const linked=new Set(existing.filter(l=>l.status==="confirmed").flatMap(memberIds));
  const rejected=new Set(existing.filter(l=>l.status==="rejected").map(reconciliationKey));
  const rows=[...transactions].sort((a,b)=>a.transaction_date.localeCompare(b.transaction_date)||a.id.localeCompare(b.id));
  const excludedCash=(row:ReconciliationTransaction)=>{
    const a=accountMap.get(row.bank_account_id??"");
    return !row.accounting_role&&a?.include_balance===false&&a.cash_account_type==="CACC"&&isKlarna(row);
  };
  const free=rows.filter(row=>!excludedCash(row)&&!row.economic_judgement&&!row.economic_exclusion_kind&&row.accounting_role!=="settlement"&&!linked.has(row.id)&&!row.reconciliation_link_id&&((row.accounting_role_source!=="user"&&row.accounting_role_source!=="grok")||!!row.liability_account_id));
  const purchases=free.filter(row=>isKlarnaPurchase(row)&&row.direction==="expense");
  const hb=free.filter(row=>isHB(row)&&bankPattern.test(text(row)));
  const candidates=new Map<string,LinkDraft>();
  function candidate(kind:LinkKind,sources:ReconciliationTransaction[],targets:ReconciliationTransaction[],mirrors:ReconciliationTransaction[],confidence:number,reason:string){
    const link:LinkDraft={kind,source_ids:sources.map(r=>r.id).sort(),target_ids:targets.map(r=>r.id).sort(),mirror_ids:mirrors.map(r=>r.id).sort(),confidence,status:"suggested",reason};
    if(new Set(memberIds(link)).size!==memberIds(link).length||new Set([...sources,...targets,...mirrors].map(r=>r.user_id)).size!==1)return;
    if([...sources,...targets,...mirrors].some(row=>row.accounting_role_source==="user"||row.accounting_role_source==="grok"))link.confidence=Math.min(link.confidence,80);
    const key=reconciliationKey(link);
    if(!rejected.has(key))candidates.set(key,link);
  }
  // Direct purchases and mirrored cash refunds. A Klarna name alone does not establish pay-now.
  for(const purchase of free.filter(isKlarnaPurchase)){
    if(purchase.direction==="income"&&!refundPattern.test(text(purchase)))continue;
    for(const payment of hb){
      if(purchase.direction!==payment.direction||purchase.amount_ore!==payment.amount_ore||Math.abs(days(payment.transaction_date,purchase.transaction_date))>3||payment.bill_id||purchase.bill_id)continue;
      if(mode(purchase)==="invoice"||invoicePattern.test(text(payment)))continue;
      candidate("klarna_direct_charge",[purchase],[payment],[],mode(purchase)==="direct"?98:72,"Same amount and direction within three days; explicit pay-now evidence required for automatic confirmation.");
    }
  }
  // Combine invoice purchases and split payments. Limit the search to a single Klarna account and a 62-day window.
  for(const payment of hb.filter(r=>r.direction==="expense"&&!r.bill_id&&!directPattern.test(text(r)))){
    const eligible=purchases.filter(p=>!p.bill_id&&mode(p)!=="direct"&&days(payment.transaction_date,p.transaction_date)>=0&&days(payment.transaction_date,p.transaction_date)<=62);
    const other=hb.filter(p=>p.direction==="expense"&&!p.bill_id&&!directPattern.test(text(p))&&p.user_id===payment.user_id&&p.id!==payment.id&&days(p.transaction_date,payment.transaction_date)>=0&&days(p.transaction_date,payment.transaction_date)<=14);
    const bounded=eligible.length<=12&&other.length<=8;
    // Large/ambiguous histories remain in the queue; don't silently truncate and auto-match.
    if(!bounded)continue;
    for(const accountId of new Set(eligible.map(p=>p.bank_account_id))){
      const sourceGroups=combinations(eligible.filter(p=>p.bank_account_id===accountId&&p.user_id===payment.user_id),4);
      const targetGroups=[[payment],...combinations(other,3).map(group=>[payment,...group])];
      for(const source of sourceGroups){
        const sourceSum=sum(source.map(p=>p.amount_ore));
        for(const target of targetGroups){
          if(sourceSum!==sum(target.map(p=>p.amount_ore))||target.some(t=>source.some(p=>days(t.transaction_date,p.transaction_date)<0)))continue;
          const strong=source.every(p=>mode(p)==="invoice")&&target.every(t=>invoicePattern.test(text(t)));
          const mirrorOptions=free.filter(p=>isKlarnaPurchase(p)&&p.bank_account_id===accountId&&p.direction==="income"&&p.user_id===payment.user_id&&!p.bill_id&&!refundPattern.test(text(p))&&(/\b(payment received|invoice payment|inbetalning|fakturabetalning|repayment)\b/u.test(text(p))));
          const mirrors:ReconciliationTransaction[]=[];
          let mirrorAmbiguous=false;
          for(const t of target){
            const possible=mirrorOptions.filter(p=>p.amount_ore===t.amount_ore&&Math.abs(days(p.transaction_date,t.transaction_date))<=3);
            if(possible.length===1&&!mirrors.some(p=>p.id===possible[0]!.id))mirrors.push(possible[0]!);
            else if(possible.length)mirrorAmbiguous=true;
          }
          // Mirror evidence must cover all payments or none; partial mirrors require review.
          const completeMirrors=mirrors.length===target.length?mirrors:[];
          candidate("klarna_invoice_payment",source,target,completeMirrors,strong&&!mirrorAmbiguous&&mirrors.length===completeMirrors.length?97:70,"Exact invoice total, purchase-before-payment and split/combined amount evidence. Explicit deferred purchase and invoice labels required for auto-confirmation.");
        }
      }
    }
  }
  // Partial payments cannot prove an invoice allocation. Offer a review only when an explicit deferred purchase is a plausible source.
  for(const payment of hb.filter(r=>r.direction==="expense"&&!r.bill_id&&invoicePattern.test(text(r)))){
    if([...candidates.values()].some(l=>l.kind==="klarna_invoice_payment"&&l.target_ids.includes(payment.id)))continue;
    const eligible=purchases.filter(p=>mode(p)==="invoice"&&!p.bill_id&&p.user_id===payment.user_id&&p.amount_ore>payment.amount_ore&&days(payment.transaction_date,p.transaction_date)>=0&&days(payment.transaction_date,p.transaction_date)<=62);
    for(const purchase of eligible.slice(0,12))candidate("klarna_invoice_payment",[purchase],[payment],[],55,"Possible partial invoice payment. Confirm against the statement before allocating liability.");
  }
  // Labelled own-account pairs are candidates only; broad discovery is exposed by suggestTransfers.
  const cash=free.filter(r=>r.bank_account_id&&!isKlarnaPurchase(r)&&accountMap.has(r.bank_account_id)&&!r.bill_id);
  for(const debit of cash.filter(r=>r.direction==="expense"))for(const credit of cash.filter(r=>r.direction==="income")){
    if(debit.bank_account_id===credit.bank_account_id||debit.amount_ore!==credit.amount_ore||Math.abs(days(debit.transaction_date,credit.transaction_date))>1)continue;
    // A Klarna-labelled debit can also be a cash transfer, but only with explicit transfer evidence.
    if((bankPattern.test(text(debit))||bankPattern.test(text(credit)))&&!isKlarnaCash(debit)&&!isKlarnaCash(credit))continue;
    const explicit=transferPattern.test(text(debit))&&transferPattern.test(text(credit));
    // The legacy review queue stays narrow; broad matching is read-only via transfers suggest.
    if(explicit||transferPattern.test(text(debit))||transferPattern.test(text(credit)))candidate("internal_transfer",[debit],[credit],[],explicit?90:65,"Equal opposite entries on two owned cash accounts; accountant confirmation required.");
  }
  // Stable reference equality is safe only within the same account. Manual lookalikes require confirmation.
  for(let i=0;i<free.length;i++)for(let j=i+1;j<free.length;j++){
    const a=free[i]!,b=free[j]!;
    if(a.user_id!==b.user_id||a.direction!==b.direction||a.amount_ore!==b.amount_ore)continue;
    const sameRef=!!a.bank_account_id&&a.bank_account_id===b.bank_account_id&&!!a.external_id&&a.external_id===b.external_id&&a.transaction_date===b.transaction_date;
    const manual=!!a.bank_account_id!==!!b.bank_account_id&&Math.abs(days(a.transaction_date,b.transaction_date))<=1&&norm(a.counterparty||a.description)===norm(b.counterparty||b.description);
    if(!sameRef&&!manual)continue;
    const canonical=a.bill_id?a:b.bill_id?b:a.bank_account_id?a:b;
    const duplicate=canonical===a?b:a;
    if(duplicate.bill_id||a.liability_account_id||b.liability_account_id||[a,b].some(row=>row.accounting_role&& !["spend","income","refund"].includes(row.accounting_role)))continue;
    candidate("duplicate",[canonical],[duplicate],[],sameRef?100:60,sameRef?"Same stable account and transaction reference.":"Manual and imported entries have the same amount, date and description; verify they represent the same payment.");
  }
  // A member participating in competing proposals cannot be automatically assigned.
  const counts=new Map<string,number>();
  for(const link of candidates.values())for(const id of memberIds(link))counts.set(id,(counts.get(id)??0)+1);
  const links=[...candidates].map(([match_key,link])=>({...link,match_key,status:link.kind!=="internal_transfer"&&link.confidence>=95&&memberIds(link).every(id=>counts.get(id)===1)?"confirmed" as const:"suggested" as const}));
  const confirmed=new Set(links.filter(l=>l.status==="confirmed").flatMap(memberIds));
  const proposed=new Set(links.filter(l=>l.status==="suggested").flatMap(memberIds));
  const pending=new Set<string>();
  const roles:RoleDraft[]=[];
  const reviews:ReviewDraft[]=[];
  const addReview=(type:string,ids:string[],question:string,suggestion:Record<string,unknown>,blocking:boolean,key?:string)=>{
    reviews.push({type,item_key:type+":"+(key??[...ids].sort().join(",")),transaction_ids:ids,question,suggestion,blocking,...(key?{link_key:key}:{})});
    if(blocking)for(const id of ids)pending.add(id);
  };
  for(const link of links.filter(l=>l.status==="suggested"))addReview("uncertain_match",memberIds(link),"Do these entries describe the same money flow?",{kind:link.kind,reason:link.reason,confidence:link.confidence},link.kind!=="internal_transfer",link.match_key);
  for(const row of free){
    if(confirmed.has(row.id))continue;
    if(proposed.has(row.id))continue;
    if(isKlarnaPurchase(row)){
      if(mode(row)==="invoice"&&row.direction==="expense"){
        if(!row.accounting_role)roles.push({id:row.id,role:"spend",liability_account_id:row.bank_account_id!,liability_delta_ore:row.amount_ore});
        addReview("unpaid_klarna_purchase",[row.id],"Deferred purchase has no matched payment. Verify outstanding liability and expected due date.",{role:"spend",liabilityAccountId:row.bank_account_id},false);
      }else if(mode(row)==="invoice"&&row.direction==="income"&&refundPattern.test(text(row))){
        if(!row.accounting_role)roles.push({id:row.id,role:"refund",liability_account_id:row.bank_account_id!,liability_delta_ore:-row.amount_ore});
      }else if(!row.accounting_role){
        addReview("unmatched_klarna_purchase",[row.id],"Is this Klarna entry a purchase, repayment receipt, refund or ordinary cash transaction? Verify the payment mode.",{direction:row.direction},true);
      }
    }else if(isHB(row)&&bankPattern.test(text(row))&&!row.accounting_role){
      const mismatches=purchases.filter(p=>p.user_id===row.user_id&&mode(p)==="direct"&&p.amount_ore!==row.amount_ore&&Math.abs(days(row.transaction_date,p.transaction_date))<=3);
      if(mismatches.length)addReview("odd_amount",[row.id,...mismatches.map(p=>p.id)].slice(0,32),"Nearby explicit pay-now purchase has a different amount. Verify fees, split payments or unrelated purchases.",{},true);
      addReview("unmatched_klarna_payment",[row.id],"Find the Klarna purchase or invoice for this Handelsbanken entry; do not assume it is new spending.",{},true);
    }else if(transferPattern.test(text(row))&&!row.accounting_role){
      addReview("unmatched_transfer",[row.id],"Find the other side of this own-account transfer.",{},true);
    }else if(row.direction==="income"&&refundPattern.test(text(row))&&!row.accounting_role){
      roles.push({id:row.id,role:"refund",liability_account_id:null,liability_delta_ore:0});
    }else if(row.reconciliation_pending&&!row.accounting_role){
      addReview("unclassified",[row.id],"This entry remains unresolved after a previous match decision. Classify it using verified evidence.",{},true);
    }
  }
  // A later instalment can extend a previously confirmed partial group without repeating purchase spending.
  for(const link of existing.filter(l=>l.status==="confirmed"&&l.kind==="klarna_invoice_payment")){
    const source=rows.filter(r=>link.source_ids.includes(r.id)),targets=rows.filter(r=>link.target_ids.includes(r.id));
    if(!source.length||!targets.length)continue;
    const remainder=sum(source.map(r=>r.amount_ore))-sum(targets.map(r=>r.amount_ore));
    if(remainder<=0)continue;
    for(const payment of hb.filter(r=>!confirmed.has(r.id)&&r.direction==="expense"&&!r.bill_id&&invoicePattern.test(text(r))&&r.user_id===source[0]!.user_id&&r.amount_ore<=remainder&&targets.every(t=>days(r.transaction_date,t.transaction_date)>=0)&&days(r.transaction_date,source[0]!.transaction_date)<=366)){
      addReview("invoice_extension",[payment.id,...link.source_ids,...link.target_ids,...link.mirror_ids],"Possible later instalment on a confirmed partial Klarna invoice. Verify before extending the group.",{draft:{kind:link.kind,source_ids:link.source_ids,target_ids:[...link.target_ids,payment.id],mirror_ids:link.mirror_ids},linkId:link.id,remainingOre:remainder},true);
      const extension=reviews.at(-1)!;
      extension.item_key="invoice_extension:"+link.id+":"+payment.id;
      extension.link_key=link.match_key;
      // The confirmed members must not be made pending by an extension suggestion.
      for(const id of memberIds(link))pending.delete(id);
    }
  }
  for(const row of rows){
    if(!isKlarna(row))continue;
    const original=row.metadata?.klarna_category;
    // Only compare an explicit textual source category, not an ISO merchant code to a user category key.
    if(typeof original==="string"&&original.trim()&&row.category!=="other"&&norm(original)!==norm(row.category)){
      addReview("category_disagreement",[row.id],"Klarna's category differs from the local category. Review the classification.",{klarnaCategory:original,category:row.category},false);
    }
    const odd=row.metadata?.bank_amount_warning;
    if(odd===true)addReview("odd_amount",[row.id],"Provider amount needs verification.",{},true);
  }
  // Do not undo a previous explicit classification merely because a new candidate exists.
  return {links,reviews,roles,pending_ids:[...pending].filter(id=>!confirmed.has(id)&&!linked.has(id)).sort()};
}
export function reconciliationReport(rows:readonly ReconciliationTransaction[],accounts:readonly ReconciliationAccount[],connections:readonly ReconciliationConnection[],month:string,lines:readonly ObligationSpend[]=[]) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error("Invalid month.");
  const selected=rows.filter(r=>r.transaction_date.slice(0,7)===month);
  const totals=transactionAccountingTotals(selected,lines.filter(l=>l.spend_date.slice(0,7)===month));
  const liabilities=accounts.filter(a=>!a.merged_into_account_id&&a.currency==="SEK"&&bankPattern.test(provider(a,connections))&&(rows.some(r=>r.liability_account_id===a.id||accounts.some(alias=>alias.id===r.liability_account_id&&alias.merged_into_account_id===a.id))||/CARD|LOAN/i.test(a.cash_account_type??""))).map(account=>{
    const accountIds=new Set([account.id,...accounts.filter(a=>a.merged_into_account_id===account.id).map(a=>a.id)]);
    const observedLiabilityOre=sum(rows.filter(r=>accountIds.has(r.liability_account_id??"")&&effectiveAccountingRole(r)!=="unresolved").map(r=>r.liability_delta_ore??0));
    const monthMovementOre=sum(selected.filter(r=>accountIds.has(r.liability_account_id??"")&&effectiveAccountingRole(r)!=="unresolved").map(r=>r.liability_delta_ore??0));
    const booked=account.active===false||account.booked_balance_at===null?null:account.reported_booked_balance_ore;
    const reportedLiabilityOre=typeof booked==="number"&&booked<=0?-booked:null;
    return {accountId:account.id,name:account.name,observedLiabilityOre,monthMovementOre,reportedLiabilityOre,reportedAt:account.booked_balance_at??null,
      differenceOre:reportedLiabilityOre===null?null:sum([observedLiabilityOre,-reportedLiabilityOre]),openingBalanceKnown:false};
  });
  const issues:string[]=[];
  if(totals.unresolvedCount)issues.push("Unresolved rows are shown separately; spending and income totals are provisional.");
  if(liabilities.some(l=>l.reportedLiabilityOre===null))issues.push("No comparable Klarna booked liability balance available.");
  if(liabilities.some(l=>l.differenceOre!==null&&l.differenceOre!==0||l.observedLiabilityOre<0))issues.push("Klarna observed liability differs from reported balance or is negative; check opening balance, missing history and payments.");
  if(liabilities.length)issues.push("Liability is movement over imported history, not a verified opening balance or historical closing balance.");
  return {month,...totals,liabilities,issues};
}

/** Only obsolete single-entry purchase reviews on positively identified cash accounts are repaired.
 * Never erase other blockers, reviewed roles, or confirmed/suggested link evidence.
 */
export type CashPurchaseReview = {id:string;type:string;status:string;transaction_ids:string[];blocking:boolean;link_id?:string|null};
export function planKlarnaCashReviewRepair(
  rows:readonly ReconciliationTransaction[], accounts:readonly ReconciliationAccount[],
  connections:readonly ReconciliationConnection[], links:readonly ExistingLink[], reviews:readonly CashPurchaseReview[],
) {
  const accountMap=new Map(accounts.filter(a=>a.currency==="SEK").map(a=>[a.id,a]));
  const rowMap=new Map(rows.map(row=>[row.id,row]));
  const obsolete=reviews.filter(review=>{
    if(review.status!=="open"||review.type!=="unmatched_klarna_purchase"||review.link_id||review.transaction_ids.length!==1)return false;
    const row=rowMap.get(review.transaction_ids[0]!);
    const account=accountMap.get(row?.bank_account_id??"");
    return !!account&&isKlarnaCashAccount(provider(account,connections),account);
  });
  const obsoleteIds=new Set(obsolete.map(review=>review.id));
  const otherBlocked=new Set(reviews.filter(review=>review.status==="open"&&review.blocking&&!obsoleteIds.has(review.id)).flatMap(review=>review.transaction_ids));
  const linked=new Set(links.filter(link=>link.status!=="rejected").flatMap(memberIds));
  const clearPendingIds=[...new Set(obsolete.flatMap(review=>review.transaction_ids))].filter(id=>{
    const row=rowMap.get(id)!;
    return row.reconciliation_pending===true&&!bankPattern.test(text(row))&&!row.accounting_role&&!row.accounting_role_source&&!row.reconciliation_link_id&&!row.liability_account_id&&!otherBlocked.has(id)&&!linked.has(id);
  });
  return {obsolete,clearPendingIds};
}
