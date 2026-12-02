import { describe,expect,it } from "vitest";
import { suggestTransfers, isKlarnaCashAccount, planKlarnaCashReviewRepair, buildReconciliationPlan, effectiveAccountingRole, economicAmounts, transactionAccountingTotals, reconciliationReport, type ReconciliationTransaction, type ReconciliationAccount, type ReconciliationConnection, type ExistingLink, type LinkDraft } from "./reconciliation";
import { mapBankTransaction, type BankTransaction } from "./bank";

const accounts:ReconciliationAccount[]=[
 {id:"hb",connection_id:"h",name:"Synthetic current",currency:"SEK"},
 {id:"hb2",connection_id:"h",name:"Synthetic savings",currency:"SEK"},
 {id:"kl",connection_id:"k",name:"Synthetic credit",currency:"SEK",cash_account_type:"CARD",reported_booked_balance_ore:-4000,booked_balance_at:"2026-03-01T12:00:00Z"},
];
const connections:ReconciliationConnection[]=[{id:"h",aspsp_name:"Svenska Handelsbanken",aspsp_country:"SE"},{id:"k",aspsp_name:"Klarna",aspsp_country:"SE"}];
function row(id:string,account:string|null,amount:number,date:string,description:string,direction:"income"|"expense"="expense",extra:Partial<ReconciliationTransaction>={}):ReconciliationTransaction{
 return {id,user_id:"synthetic-owner",bank_account_id:account,amount_ore:amount,transaction_date:date,description,category:"other",direction,...extra};
}
const direct=(id="p",amount=1234,date="2026-02-01")=>row(id,"kl",amount,date,"Synthetic merchant pay now");
const deferred=(id="p",amount=10000,date="2026-01-03")=>row(id,"kl",amount,date,"Synthetic merchant pay later");
const debit=(id="h1",amount=1234,date="2026-02-02",description="KLARNA AB")=>row(id,"hb",amount,date,description);
const plan=(rows:ReconciliationTransaction[],links:ExistingLink[]=[])=>buildReconciliationPlan(rows,accounts,connections,links);
function confirmed(rows:ReconciliationTransaction[],link:LinkDraft):ReconciliationTransaction[]{
 // Mirror the database's atomic role assignment for pure reporting scenarios.
 const liability=link.kind==="klarna_invoice_payment"?"kl":null;
 return rows.map(r=>{
   const source=link.source_ids.includes(r.id),target=link.target_ids.includes(r.id),mirror=link.mirror_ids.includes(r.id);
   if(!source&&!target&&!mirror)return r;
   return {...r,reconciliation_pending:false,accounting_role:mirror?"ignored_duplicate":link.kind==="internal_transfer"?"transfer":target?(liability?"debt_repayment":"ignored_duplicate"):r.direction==="income"?"refund":"spend",
      liability_account_id:mirror?null:liability,liability_delta_ore:liability?(source?r.amount_ore:target?-r.amount_ore:0):0};
 });
}
describe("direct Klarna and ordinary bank flows",()=>{
 it("counts an explicit pay-now purchase once, leaving the debit as evidence",()=>{
   const rows=[direct(),debit(),row("normal","hb",900,"2026-02-03","Synthetic cafe"),row("salary","hb",50000,"2026-02-25","Synthetic salary","income")];
   const result=plan(rows);
   expect(result.links).toHaveLength(1);
   expect(result.links[0]).toMatchObject({kind:"klarna_direct_charge",status:"confirmed",source_ids:["p"],target_ids:["h1"]});
   expect(transactionAccountingTotals(confirmed(rows,result.links[0]!))).toMatchObject({spendOre:2134,incomeOre:50000,ignoredDuplicateOre:1234,unresolvedCount:0});
 });
 it("does not automatically merge a generic Klarna debit without payment-mode evidence",()=>{
   const result=plan([row("p","kl",1234,"2026-02-01","Synthetic shop"),debit()]);
   expect(result.links.some(l=>l.status==="confirmed")).toBe(false);
   expect(result.pending_ids).toEqual(["h1","p"]);
 });
 it("rejects false matches for different amounts, distant dates or competing equal purchases",()=>{
   expect(plan([direct(),debit("h1",1235)]).links).toEqual([]);
   expect(plan([direct(),debit("h1",1234,"2026-02-10")]).links).toEqual([]);
   const ambiguous=plan([direct(),direct("p2"),debit()]);
   expect(ambiguous.links).toHaveLength(2);
   expect(ambiguous.links.every(l=>l.status==="suggested")).toBe(true);
   expect(ambiguous.pending_ids).toEqual(["h1","p","p2"]);
 });
 it("detects amount discrepancies and unmatched bank entries",()=>{
   const result=plan([direct(),debit("h1",1200)]);
   expect(result.reviews.map(q=>q.type)).toContain("odd_amount");
   expect(result.reviews.map(q=>q.type)).toContain("unmatched_klarna_payment");
 });
 it("counts ordinary credits and debits without classifying unrelated opposite entries as transfers",()=>{
   const rows=[row("a","hb",500,"2026-02-01","Synthetic store"),row("b","hb2",500,"2026-02-01","Synthetic income","income")];
   expect(plan(rows).links).toEqual([]);
   expect(transactionAccountingTotals(rows)).toMatchObject({incomeOre:500,spendOre:500,transfersOre:0});
 });
});
describe("deferred purchases and invoices",()=>{
 it("recognises an unpaid known deferred purchase as spend and liability",()=>{
   const result=plan([deferred()]);
   expect(result.roles).toEqual([{id:"p",role:"spend",liability_account_id:"kl",liability_delta_ore:10000}]);
   expect(result.reviews[0]).toMatchObject({type:"unpaid_klarna_purchase",blocking:false});
 });
 it("matches combined purchases and split invoice payments, with exact integer sums",()=>{
   const rows=[deferred("a",3000),deferred("b",7000,"2026-01-09"),debit("h1",4000,"2026-02-01","KLARNA invoice"),debit("h2",6000,"2026-02-04","KLARNA invoice")];
   const result=plan(rows);
   const link=result.links.find(l=>l.status==="confirmed")!;
   expect(link).toMatchObject({kind:"klarna_invoice_payment",source_ids:["a","b"],target_ids:["h1","h2"]});
   const accounted=confirmed(rows,link);
   expect(reconciliationReport(accounted,accounts,connections,"2026-01")).toMatchObject({spendOre:10000,debtRepaymentsOre:0});
   expect(reconciliationReport(accounted,accounts,connections,"2026-02")).toMatchObject({spendOre:0,debtRepaymentsOre:10000});
   expect(reconciliationReport(accounted,accounts,connections,"2026-02").liabilities[0]).toMatchObject({observedLiabilityOre:0,differenceOre:-4000});
 });
 it("matches many purchases to one invoice without recording invoice receipts as income",()=>{
   const rows=[deferred("a",2000),deferred("b",3000),debit("h1",5000,"2026-02-01","KLARNA invoice"),row("receipt","kl",5000,"2026-02-02","Invoice payment received","income")];
   const link=plan(rows).links.find(l=>l.status==="confirmed")!;
   expect(link).toMatchObject({source_ids:["a","b"],target_ids:["h1"],mirror_ids:["receipt"]});
   expect(transactionAccountingTotals(confirmed(rows,link))).toMatchObject({spendOre:5000,incomeOre:0,debtRepaymentsOre:5000,ignoredDuplicateOre:5000});
 });
 it("suggests a partial payment and can extend a confirmed group without a second purchase",()=>{
   const p=deferred(),h1=debit("h1",4000,"2026-02-01","KLARNA invoice");
   const partial=plan([p,h1]).links[0]!;
   expect(partial).toMatchObject({kind:"klarna_invoice_payment",status:"suggested"});
   const old:ExistingLink={...partial,id:"link",status:"confirmed"};
   const rows=[...confirmed([p,h1],old),debit("h2",6000,"2026-02-10","KLARNA invoice")];
   const next=plan(rows,[old]);
   const extension=next.reviews.find(q=>q.type==="invoice_extension")!;
   expect(extension.suggestion).toMatchObject({linkId:"link",remainingOre:6000,draft:{source_ids:["p"],target_ids:["h1","h2"]}});
   expect(next.pending_ids).toEqual(["h2"]);
 });
 it("does not auto-allocate ambiguous groups, or silently truncate oversized searches",()=>{
   const rows=[deferred("a",1000),deferred("b",1000),debit("h1",1000,"2026-02-01","KLARNA invoice")];
   expect(plan(rows).links.every(l=>l.status==="suggested")).toBe(true);
   const large=[...Array.from({length:13},(_,i)=>deferred("p"+i,1000)),debit("h1",13000,"2026-02-01","KLARNA invoice")];
   expect(plan(large).links.some(l=>l.status==="confirmed")).toBe(false);
   expect(plan(large).reviews.some(q=>q.type==="unmatched_klarna_payment")).toBe(true);
 });
});
describe("refunds, transfers, duplicates and review",()=>{
 it("nets a direct refund once and does not treat it as income",()=>{
   const rows=[row("refund","kl",900,"2026-02-01","Synthetic refund pay now","income"),row("credit","hb",900,"2026-02-02","KLARNA AB","income")];
   const result=plan(rows);
   expect(result.links[0]?.status).toBe("confirmed");
   expect(transactionAccountingTotals(confirmed(rows,result.links[0]!))).toMatchObject({refundOre:900,expenseOre:-900,incomeOre:0});
   expect(plan([row("refund","kl",500,"2026-02-02","Refund pay later","income")]).roles).toEqual([{id:"refund",role:"refund",liability_account_id:"kl",liability_delta_ore:-500}]);
 });
 it("counts internal transfer volume once without spending or income",()=>{
   const rows=[row("out","hb",700,"2026-02-01","Own account transfer"),row("in","hb2",700,"2026-02-01","Internal transfer between own accounts","income")];
   const link=plan(rows).links[0]!;
   expect(link).toMatchObject({kind:"internal_transfer",status:"suggested"});
   expect(plan(rows).pending_ids).toEqual([]);
   expect(transactionAccountingTotals(rows)).toMatchObject({incomeOre:700,expenseOre:700});
   expect(transactionAccountingTotals(confirmed(rows,link))).toMatchObject({spendOre:0,incomeOre:0,transfersOre:700,transferCreditsOre:700});
 });
 it("suggests manual duplicate evidence, auto-confirms stable references only",()=>{
   const a=row("a","hb",100,"2026-02-01","Synthetic merchant","expense",{external_id:"stable"});
   const b={...a,id:"b"};
   expect(plan([a,b]).links[0]).toMatchObject({kind:"duplicate",status:"confirmed"});
   expect(plan([a,{...b,external_id:"different"}]).links).toEqual([]);
   expect(plan([a,{...b,bank_account_id:null,external_id:null}]).links[0]).toMatchObject({kind:"duplicate",status:"suggested"});
   expect(plan([a,{...b,bank_account_id:null,amount_ore:101}]).links).toEqual([]);
 });
 it("never automatically repeats a rejected link or links different owners",()=>{
   const rows=[direct(),debit()];
   const link=plan(rows).links[0]!;
   expect(plan(rows,[{...link,id:"rejected",status:"rejected"}]).links).toEqual([]);
   expect(plan([direct(),{...debit(),user_id:"another-owner"}]).links).toEqual([]);
 });
 it("exposes unresolved amounts separately rather than silently dropping them",()=>{
   const rows=[{...direct(),reconciliation_pending:true},{...debit(),reconciliation_pending:true}];
   expect(effectiveAccountingRole(rows[0]!)).toBe("unresolved");
   expect(economicAmounts(rows[0]!)).toEqual({incomeOre:0,expenseOre:0});
   expect(transactionAccountingTotals(rows)).toMatchObject({spendOre:0,unresolvedExpenseOre:2468,unresolvedCount:2});
   expect(reconciliationReport(rows,accounts,connections,"2026-02").issues[0]).toContain("provisional");
 });
 it("creates category disagreements only for preserved textual provider categories",()=>{
   const result=plan([row("p","kl",500,"2026-02-01","Synthetic merchant","expense",{category:"shopping",metadata:{klarna_category:"Food",bank_merchant_category_code:"1234"}})]);
   expect(result.reviews.find(q=>q.type==="category_disagreement")?.suggestion).toEqual({klarnaCategory:"Food",category:"shopping"});
 });
 it("preserves source category and MCC when available, without fabricating a category",()=>{
   const tx:BankTransaction={entry_reference:"synthetic",status:"BOOK",transaction_amount:{amount:"12.34",currency:"SEK"},credit_debit_indicator:"DBIT",booking_date:"2026-02-01",category:"Food",merchant_category_code:"1234"};
   expect(mapBankTransaction(tx,"owner","account",[],[],"Klarna")).toMatchObject({metadata:{klarna_category:"Food",bank_merchant_category_code:"1234"},reconciliation_pending:true});
 });
});

describe("Klarna payment/current-account activity",()=>{
 const cashAccount:ReconciliationAccount={id:"kl-cash",connection_id:"k",name:"Synthetic payment account",currency:"SEK",cash_account_type:"CACC"};
 const withCash=[...accounts,cashAccount];
 const plain=(id:string,direction:"income"|"expense"="expense",extra:Partial<ReconciliationTransaction>={})=>row(id,"kl-cash",1234,"2026-02-01","Bank transaction",direction,extra);
 const cashPlan=(rows:ReconciliationTransaction[])=>buildReconciliationPlan(rows,withCash,connections);
 it("recognises cash products without treating credit or unknown products as cash",()=>{
   expect(isKlarnaCashAccount("Klarna Bank",cashAccount)).toBe(true);
   expect(isKlarnaCashAccount("Klarna",{name:"Betalkonto"})).toBe(true);
   expect(isKlarnaCashAccount("Klarna",{name:"Synthetic",cash_account_type:"SVGS"})).toBe(true);
   expect(isKlarnaCashAccount("Klarna",{name:"Payment account",cash_account_type:"CARD"})).toBe(false);
   expect(isKlarnaCashAccount("Klarna",{name:"Unknown product"})).toBe(false);
   expect(isKlarnaCashAccount("Handelsbanken",cashAccount)).toBe(false);
 });
 it("does not create purchase reviews or purchase candidates for ordinary Klarna cash movements",()=>{
   const result=cashPlan([plain("out"),plain("in","income"),debit()]);
   expect(result.reviews.filter(q=>q.type==="unmatched_klarna_purchase")).toEqual([]);
   expect(result.links.filter(l=>l.kind==="klarna_direct_charge"||l.kind==="klarna_invoice_payment")).toEqual([]);
   expect(result.pending_ids).toEqual(["h1"]);
   expect(transactionAccountingTotals([plain("out"),plain("in","income")])).toMatchObject({incomeOre:1234,spendOre:1234,unresolvedCount:0});
 });
 it("permits matching transfers with evidence but never assumes equal amounts are transfers",()=>{
   const outgoing=debit("h1",1234,"2026-02-01","KLARNA AB own account transfer");
   const result=cashPlan([outgoing,plain("in","income")]);
   expect(result.links).toHaveLength(1);
   expect(result.links[0]).toMatchObject({kind:"internal_transfer",status:"suggested",source_ids:["h1"],target_ids:["in"]});
   expect(cashPlan([debit(),plain("in","income")]).links).toEqual([]);
 });
 it("repairs only open obsolete cash purchase reviews and preserves other pending evidence",()=>{
   const rows=[plain("clear","income",{reconciliation_pending:true}),plain("blocked","expense",{reconciliation_pending:true}),plain("reviewed","expense",{reconciliation_pending:true,accounting_role_source:"user"}),plain("linked","expense",{reconciliation_pending:true}),direct("credit")];
   const q=(id:string,tx:string,type="unmatched_klarna_purchase",status="open")=>({id,type,status,transaction_ids:[tx],blocking:true,link_id:null});
   const reviews=[q("a","clear"),q("b","blocked"),q("c","reviewed"),q("d","linked"),q("e","credit"),q("other","blocked","import_gap"),q("closed","clear","unmatched_klarna_purchase","resolved")];
   const links:ExistingLink[]=[{id:"old-link",match_key:"synthetic",kind:"duplicate",source_ids:["linked"],target_ids:["other"],mirror_ids:[],status:"suggested",confidence:60,reason:"Synthetic evidence"}];
   const repair=planKlarnaCashReviewRepair(rows,withCash,connections,links,reviews);
   expect(repair.obsolete.map(item=>item.id)).toEqual(["a","b","c","d"]);
   expect(repair.clearPendingIds).toEqual(["clear"]);
   expect(rows[0]!.reconciliation_pending).toBe(true);
 });
});

describe("v2.7 accurate spend",()=>{
 it("discovers equal next-day opposite entries without a description heuristic, including ambiguous pairs",()=>{
   const out=row("out","hb",700,"2026-02-01","Synthetic mobile transfer");
   const credit=row("in","hb2",700,"2026-02-02","Synthetic generic credit","income");
   const other=row("other","hb2",700,"2026-02-01","Synthetic same amount","income");
   const list=[out,credit,other,row("late","hb2",700,"2026-02-03","Too late","income"),row("same","hb",700,"2026-02-01","Same account","income"),{...credit,id:"foreign",user_id:"other-owner"},{...credit,id:"settled",accounting_role:"settlement" as const}];
   expect(suggestTransfers(list,accounts)).toMatchObject([{source_id:"out",target_id:"in",ambiguous:true},{source_id:"out",target_id:"other",ambiguous:true}]);
   const rejected:ExistingLink={id:"reject",kind:"internal_transfer",source_ids:["out"],target_ids:["in"],mirror_ids:[],match_key:"internal_transfer:out:in:",status:"rejected",confidence:100,reason:"Not same flow"};
   expect(suggestTransfers(list,accounts,[rejected])).toMatchObject([{source_id:"out",target_id:"other",ambiguous:false}]);
   expect(suggestTransfers(list,accounts,[{...rejected,status:"confirmed"}])).toEqual([]);
   expect(suggestTransfers([out,{...credit,economic_judgement:true}],accounts)).toEqual([]);
 });
 it("excludes unclassified Klarna mirrors, explicit debt principal and collector amounts and retains the original total",()=>{
   const rows=[
     row("purchase","hb",900,"2026-02-01","Synthetic purchase"),
     row("principal","hb",1200,"2026-02-01","Synthetic repayment","expense",{economic_excluded_ore:1000,economic_exclusion_kind:"loan_principal",economic_judgement:true}),
     row("collector","hb",500,"2026-02-01","Synthetic collector","expense",{economic_excluded_ore:500,economic_exclusion_kind:"debt_collector",economic_judgement:true}),
     row("mirror","kl",800,"2026-02-01","Synthetic invoice mirror","expense",{economic_excluded_ore:800,economic_exclusion_kind:"klarna_invoice_mirror",economic_judgement:true}),
     row("unclassified","kl",700,"2026-02-01","Synthetic card credit","income",{economic_excluded_ore:700,economic_exclusion_kind:"klarna_unclassified"}),
     row("income","hb",2000,"2026-02-01","Synthetic wages","income"),
     row("settlement","hb",800,"2026-02-01","Synthetic settlement","expense",{accounting_role:"settlement"}),
     row("transfer","hb",700,"2026-02-01","Synthetic transfer","expense",{accounting_role:"transfer"}),
     row("credit","hb2",700,"2026-02-01","Synthetic transfer credit","income",{accounting_role:"transfer"}),
   ];
   const result=transactionAccountingTotals(rows,[{amount_ore:800,spend_date:"2026-02-01"}]);
   expect(result).toMatchObject({trueSpendOre:1900,trueIncomeOre:2000,legacyExpenseOre:4200,legacyIncomeOre:2700,consumptionOre:1100,obligationSpendOre:800,debtRepaymentsOre:1500,loanPrincipalOre:1000,debtCollectorOre:500,klarnaMirrorOre:800,unclassifiedKlarnaCreditOre:700,settlementsOre:800,transfersOre:700,unresolvedCount:1});
   expect(economicAmounts(rows[1]!)).toEqual({incomeOre:0,expenseOre:200});
   expect(transactionAccountingTotals(rows,[],[{amount_ore:800}])).toMatchObject({trueSpendOre:1900,undatedObligationSpendOre:800,undatedObligationLineCount:1});
 });
 it("does not automatically classify excluded CACC rows or override explicit judgement",()=>{
   const excluded=[...accounts,{id:"cash-card",connection_id:"k",name:"Synthetic card account",currency:"SEK",cash_account_type:"CACC",include_balance:false}];
   const tx=row("mirror","cash-card",800,"2026-02-01","Synthetic bank transaction");
   const reviewed=row("reviewed","hb",100,"2026-02-01","Synthetic refund","income",{economic_judgement:true});
   const result=buildReconciliationPlan([tx,reviewed],excluded,connections);
   expect(result.links).toEqual([]);expect(result.roles).toEqual([]);expect(result.pending_ids).toEqual([]);
 });
});
