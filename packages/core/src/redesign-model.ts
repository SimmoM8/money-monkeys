import type { FinanceSnapshot } from "./finance-repository";
import type { BankAccount, DataRow } from "./index";
import type { DueItem } from "./payday";
import { assumptionPlan } from "./assumptions";
import { buildDue } from "./payday";
import { incomeDateForMonth, planningBalance } from "./planning";
import { monthBounds, shiftMonth, swedenToday } from "./dates";
import { checkedAdd } from "./money";
import { economicAmounts, effectiveAccountingRole, transactionAccountingTotals } from "./reconciliation";

export const WORKSPACE_GROUPS = ["Debt repayments","Housing & bills","Subscriptions","Everyday"] as const;
export type SpendingGroup = typeof WORKSPACE_GROUPS[number];
export type ScenarioKey = "rent" | "csn" | "small";
type CommitmentStatus = "firm" | "family" | "disputed" | "unknown" | "duplicate";
type CommitmentRule = {status:CommitmentStatus; label?:string; detail?:string; duplicateOf?:string; noDueDate?:boolean; scenario?:ScenarioKey; rationale:string};
type AssumptionRule = {scenario:ScenarioKey; rationale:string};
export type WorkspaceJudgements = {commitments:Record<string,CommitmentRule>; assumptions:Record<string,AssumptionRule>; groups:Record<string,SpendingGroup>; warnings:string[]};
export type WorkspaceExtras = {accounts:readonly Pick<BankAccount,"id"|"name"|"iban_masked">[];plans:readonly DataRow[];notes:readonly DataRow[]};
export const EMPTY_WORKSPACE_EXTRAS:WorkspaceExtras={accounts:[],plans:[],notes:[]};
export const sumOre=(values:readonly number[])=>values.reduce((total,value)=>checkedAdd(total,value),0);
const obj=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const string=(value:unknown)=>typeof value==="string"&&value.trim()?value:undefined;
const scenario=(value:unknown):value is ScenarioKey=>value==="rent"||value==="csn"||value==="small";
const status=(value:unknown):value is CommitmentStatus=>value==="firm"||value==="family"||value==="disputed"||value==="unknown"||value==="duplicate";
function latestPlan(plans:readonly DataRow[],period:string){
 return plans.filter(p=>p.period===period&&(p.author==="grok"||p.author==="user")).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))||Number(b.version??0)-Number(a.version??0)||String(a.id).localeCompare(String(b.id)))[0];
}
/** Stored accountant presentation/relationship decisions; no inference from merchant names or notes. */
export function workspaceJudgements(extras:WorkspaceExtras):WorkspaceJudgements{
 const payload=obj(latestPlan(extras.plans,"workspace")?.payload);
 const commitments:WorkspaceJudgements["commitments"]=Object.create(null),assumptions:WorkspaceJudgements["assumptions"]=Object.create(null),groups:WorkspaceJudgements["groups"]=Object.create(null),warnings:string[]=[];
 for(const [key,value] of Object.entries(obj(payload.commitments))){
   const r=obj(value),rationale=string(r.rationale),label=string(r.label),detail=string(r.detail),duplicateOf=string(r.duplicateOf);
   if(!/^(bill|debt|obligation|subscription):[a-zA-Z0-9-]+$/.test(key)||!status(r.status)||!rationale||(r.status==="duplicate"&&!duplicateOf)){warnings.push("An invalid commitment judgement was ignored. Review the workspace plan.");continue;}
   commitments[key]={status:r.status,rationale,...(label?{label}:{}),...(detail?{detail}:{}),...(duplicateOf?{duplicateOf}:{}),...(r.noDueDate===true?{noDueDate:true}:{}),...(scenario(r.scenario)?{scenario:r.scenario}:{})};
 }
 for(const [key,value] of Object.entries(obj(payload.assumptions))){
   const r=obj(value),rationale=string(r.rationale);if(scenario(r.scenario)&&rationale)assumptions[key]={scenario:r.scenario,rationale};
 }
 for(const [key,value] of Object.entries(obj(payload.groups)))if(WORKSPACE_GROUPS.includes(value as SpendingGroup))groups[key]=value as SpendingGroup;
 return {commitments,assumptions,groups,warnings};
}
export function workspaceNote(extras:WorkspaceExtras,page:string,month?:string){
 const plan=latestPlan(extras.plans,"workspace:"+page+(month?":"+month:""))??latestPlan(extras.plans,"workspace:"+page);
 const note=extras.notes.filter(n=>n.author==="grok"&&n.entity_id===null&&n.entity_type===null).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)))[0];
 const row=plan??(page==="home"?note:undefined);
 return row&&typeof row.body==="string"&&row.body.trim()?{body:row.body,updatedAt:String(row.updated_at)}:null;
}
export type WorkspaceDebt={id:string;name:string;detail:string;remainingOre:number;paidOre:number;dueOre:number;date:string|null;status:CommitmentStatus;source:"bill"|"debt"|"obligation";items:DueItem[];rationale?:string};
const commitmentId=(item:DueItem)=>item.source+":"+item.id;
function obligationName(snapshot:FinanceSnapshot,id:string,kind:string,period:string|null){
 const merchants=[...new Set(snapshot.obligationLines.filter(l=>l.obligation_id===id&&l.amount_ore>0).map(l=>l.merchant).filter(Boolean))];
 return kind==="klarna_monthly_invoice"?"Klarna invoice "+(period??"").slice(0,7):merchants.length===1?merchants[0]!+" · Klarna":kind==="klarna_payment_plan"?"Klarna payment plan":"Klarna purchase";
}
export function workspaceCommitments(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements){
 const monthEnd=monthBounds(today.slice(0,7)).end;
 const horizon=through>monthEnd?through:monthEnd;
 const raw=buildDue(snapshot,today,Math.max(0,Math.round((Date.parse(horizon)-Date.parse(today))/86400000)));
 const obligations=(snapshot.planning?.obligations??[]).filter(o=>o.status==="open"||o.status==="partial");
 const firmCandidates=new Set([...snapshot.debts.filter(d=>d.remaining_balance_ore>0).map(d=>"debt:"+d.id),...obligations.map(o=>"obligation:"+o.id),...raw.items.filter(i=>i.source==="bill").map(i=>"bill:"+i.id)]);
 const rules=judgements.commitments;
 const warnings=[...judgements.warnings,...raw.warnings.map(w=>w.message)];
 const ruleStatus=(id:string):CommitmentStatus=>{
   const rule=rules[id];if(!rule)return "firm";
   if(rule.status==="duplicate"){
     const target=rule.duplicateOf??"",targetRule=rules[target];
     if(id===target||!firmCandidates.has(target)||(targetRule&&targetRule.status!=="firm")){warnings.push("A duplicate relationship has no active firm target. Both records remain visible until reviewed.");return "firm";}
   }
   return rule.status;
 };
 const items=raw.items;
 const retained=items.filter(i=>i.dueDate<=through&&ruleStatus(commitmentId(i))==="firm"&&!rules[commitmentId(i)]?.noDueDate);
 const debtRows:WorkspaceDebt[]=[];
 const add=(id:string,source:WorkspaceDebt["source"],name:string,detail:string,remainingOre:number,paidOre:number,related:DueItem[])=>{
   if(remainingOre<=0)return;
   const rule=rules[id],kind=ruleStatus(id),scheduled=rule?.noDueDate||kind!=="firm"?[]:related;
   debtRows.push({id,source,name:rule?.label??name,detail:rule?.detail??detail,remainingOre,paidOre,dueOre:Math.min(remainingOre,sumOre(scheduled.filter(i=>i.dueDate<=monthEnd).map(i=>i.amountOre))),date:scheduled[0]?.dueDate??null,status:kind,items:scheduled,...(rule?.rationale?{rationale:rule.rationale}:{})});
 };
 for(const d of snapshot.debts)add("debt:"+d.id,"debt",d.creditor,d.notes??"Recorded debt",d.remaining_balance_ore,Math.max(0,d.original_amount_ore-d.remaining_balance_ore),items.filter(i=>i.source==="debt"&&i.id===d.id));
 for(const o of obligations){
   const paid=sumOre((snapshot.planning?.settlements??[]).filter(s=>s.obligation_id===o.id).map(s=>s.amount_ore));
   add("obligation:"+o.id,"obligation",obligationName(snapshot,o.id,o.kind,o.period_end),o.kind==="klarna_payment_plan"?"Payment plan":"Recorded obligation",Math.max(0,o.total_ore-paid),paid,items.filter(i=>i.source==="obligation"&&i.id===o.id));
 }
 // A future recurring bill is a forecast commitment, not an already outstanding debt.
 for(const b of snapshot.bills){
   const related=items.filter(i=>i.source==="bill"&&i.id===b.id&&i.dueDate<=today);
   const oneOff=items.filter(i=>i.source==="bill"&&i.id===b.id&&b.recurrence==="none"&&i.dueDate<=monthEnd);
   const owing=related.length?related:oneOff;
   add("bill:"+b.id,"bill",b.title,b.notes??"Unpaid bill",sumOre(owing.map(i=>i.amountOre)),sumOre(owing.map(i=>i.source==="bill"?i.occurrence.paidOre:0)),owing);
 }
 const firm=debtRows.filter(d=>d.status==="firm"),family=debtRows.filter(d=>d.status==="family"),excluded=debtRows.filter(d=>d.status!=="firm"&&d.status!=="family");
 if(obligations.length&&(snapshot.debts.length||snapshot.bills.length))warnings.push("Recorded debts, bills and obligations may overlap. Only explicit, valid duplicate relationships are removed. Review unlinked records before relying on the total.");
 return {items:retained,firm,family,excluded,warnings:[...new Set(warnings)],totalOre:sumOre(firm.map(d=>d.remainingOre))};
}

export type WorkspaceEvent={id:string;date:string;name:string;detail:string;tag:string;amountOre:number;minOre:number;maxOre:number;source:DueItem["source"]|"income"|"assumption";due?:DueItem;scenario?:ScenarioKey};
export type WorkspacePoint=WorkspaceEvent&{afterOre:number|null};
export type WorkspaceForecast={cashOre:number|null;balanceStale:boolean;events:WorkspaceEvent[];points:WorkspacePoint[];payday:string|null;paydayOre:number|null;afterPaydayOre:number|null;lowestBeforePaydayOre:number|null;endOre:number|null;dueMinOre:number;dueMaxOre:number;scenarios:Record<ScenarioKey,{minOre:number;maxOre:number;count:number}>;warnings:string[];commitments:ReturnType<typeof workspaceCommitments>;accounts:{name:string;amountOre:number|null}[]};
export function runningBalance(cash:number|null,events:readonly WorkspaceEvent[]):WorkspacePoint[]{
 let afterOre=cash;
 return [...events].sort((a,b)=>a.date.localeCompare(b.date)||Number(a.amountOre>0)-Number(b.amountOre>0)||a.id.localeCompare(b.id)).map(e=>{afterOre=afterOre===null?null:checkedAdd(afterOre,e.amountOre);return {...e,afterOre};});
}
export function workspaceForecast(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements,extras:WorkspaceExtras,options:{rent:boolean;csn:boolean;small:boolean}):WorkspaceForecast{
 const commitments=workspaceCommitments(snapshot,today,through,judgements),plan=assumptionPlan(snapshot,today),balance=planningBalance(snapshot,today);
 const cashOre=balance?.amount_ore??null;
 const balanceStale=!balance||balance.bank_balance_stale===true||swedenToday(new Date(balance.bank_balance_at??balance.as_of))!==today;
 const events:WorkspaceEvent[]=[],optional:WorkspaceEvent[]=[],unselectedOutflows:WorkspaceEvent[]=[];
 const warnings=[...commitments.warnings,...plan.warnings.map(w=>w.message)];
 function add(e:WorkspaceEvent){if(e.scenario)optional.push(e);else events.push(e);}
 for(const i of commitments.items){
   const rule=judgements.commitments[commitmentId(i)],scenario=rule?.scenario??(i.source==="subscription"?"small":undefined);
   const debt=commitments.firm.find(d=>d.id===commitmentId(i));
   add({id:commitmentId(i)+":"+i.dueDate,date:i.dueDate<today?today:i.dueDate,name:rule?.label??debt?.name??i.name,detail:rule?.detail??(i.overdue?"Overdue · originally "+i.dueDate:i.source),tag:i.source,source:i.source,amountOre:-i.amountOre,minOre:i.amountOre,maxOre:i.amountOre,due:i,...(scenario?{scenario}:{})});
 }
 for(let month=today.slice(0,7);month<=through.slice(0,7);month=shiftMonth(month,1)){
   for(const s of snapshot.income){
     const date=incomeDateForMonth(s,month);if(!date||date<today||date>through)continue;
     if(s.uncertain){warnings.push("Uncertain income excluded from scheduled cash: "+s.name+". Use a dated accountant assumption for a scenario.");continue;}
     add({id:"income:"+s.id+":"+date,date,name:s.name,detail:"Recorded income source",tag:"income",source:"income",amountOre:s.amount_ore,minOre:s.amount_ore,maxOre:s.amount_ore});
   }
   if(shiftMonth(month,1)===month)break;
 }
 for(const a of plan.rows.filter(a=>a.expected_date<=through)){
   const rule=judgements.assumptions[a.assumption_id];
   // An explicit CSN inflow assumption can be displayed as a CSN range without inventing a value.
   const scenario=rule?.scenario??(a.direction==="inflow"&&a.confidence!=="certain"&&/\bcsn\b/i.test(a.name)?"csn":undefined);
   const e:WorkspaceEvent={id:"assumption:"+a.assumption_id,date:a.expected_date,name:a.name,detail:a.confidence+" · "+a.rationale,tag:a.direction==="inflow"?"income estimate":"estimate",source:"assumption",amountOre:a.direction==="inflow"?a.min_amount_ore:-a.max_amount_ore,minOre:a.min_amount_ore,maxOre:a.max_amount_ore,...(scenario?{scenario}:{})};
   if(scenario&&((scenario==="csn")!==(a.direction==="inflow"))){warnings.push("Scenario direction does not agree with assumption "+a.name+". Review its label.");if(a.direction==="outflow")unselectedOutflows.push(e);continue;}
   if(scenario)add(e);
   else if(a.confidence==="certain")add(e);
   else {if(a.direction==="outflow")unselectedOutflows.push(e);warnings.push(a.name+": "+a.confidence+" assumption, "+a.rationale+" (not in scheduled line).");}
 }
 const payday=events.filter(e=>e.amountOre>0).map(e=>e.date).sort()[0]??null;
 const paydayOre=payday?sumOre(events.filter(e=>e.date===payday&&e.amountOre>0).map(e=>e.amountOre)):null;
 // Uncertain CSN is a callout, not a component of the baseline chart.
 const scenarios={rent:{minOre:0,maxOre:0,count:0},csn:{minOre:0,maxOre:0,count:0},small:{minOre:0,maxOre:0,count:0}};
 for(const e of optional){const k=e.scenario!;scenarios[k].count++;scenarios[k].minOre=checkedAdd(scenarios[k].minOre,e.minOre);scenarios[k].maxOre=checkedAdd(scenarios[k].maxOre,e.maxOre);}
 const scheduled=[...events,...optional.filter(e=>e.scenario!=="csn"&&options[e.scenario!])];
 const points=runningBalance(cashOre,scheduled);
 const before=points.filter(p=>payday===null||p.date<payday||p.date===payday&&p.amountOre<0);
 const low=cashOre===null?null:Math.min(cashOre,...before.map(p=>p.afterOre!));
 const afterPaydayOre=payday?points.filter(p=>p.date===payday).at(-1)?.afterOre??null:null;
 const due=events.concat(optional,unselectedOutflows).filter(e=>e.amountOre<0&&e.scenario!=="csn"&&(payday===null||e.date<=payday));
 const accounts=(snapshot.planning?.accounts??[]).filter(a=>a.include_balance&&a.currency==="SEK"&&!a.merged_into_account_id&&!snapshot.planning?.connections.find(c=>c.id===a.connection_id)?.disconnected_at).map(a=>{const info=extras.accounts.find(b=>b.id===a.id);return {name:info?.name??info?.iban_masked??"Selected account",amountOre:a.last_balance_ore};});
 if(balanceStale)warnings.push("Cash may be missing or stale. Refresh bank balances before relying on the projection.");
 if(balance?.balance_source!=="bank"&&balance)warnings.push("The cash balance is a manual snapshot, not verified bank cash.");
 if(!payday)warnings.push("No confirmed income date within this range.");
 if(optional.some(e=>e.scenario==="small"&&!options.small))warnings.push("The scheduled line omits optional subscriptions and small bills. Due-before-payday includes them.");
 return {cashOre,balanceStale,events:scheduled,points,payday,paydayOre,afterPaydayOre,lowestBeforePaydayOre:low,endOre:points.at(-1)?.afterOre??cashOre,dueMinOre:sumOre(due.map(e=>e.minOre)),dueMaxOre:sumOre(due.map(e=>e.maxOre)),scenarios,warnings:[...new Set(warnings)],commitments,accounts};
}

export type SpendingRow={id:string;date:string;name:string;category:string;label:string;group:SpendingGroup;amountOre:number;direction:"income"|"expense";note?:string};
export function spendingGroup(category:string,judgements:WorkspaceJudgements):SpendingGroup{
 return judgements.groups[category]??(category==="debt"||category==="debt-repayment"?"Debt repayments":["rent","housing","utilities","phone","bills","electricity","internet"].includes(category)?"Housing & bills":category==="subscriptions"?"Subscriptions":"Everyday");
}
export function workspaceSpending(snapshot:FinanceSnapshot,month:string,judgements:WorkspaceJudgements){
 const rows:SpendingRow[]=[];
 const categories=new Map(snapshot.categories.map(c=>[c.key,c.name]));
 const tx=snapshot.transactions.filter(t=>t.transaction_date.slice(0,7)===month);
 const lines=snapshot.obligationLines.filter(l=>l.spend_date.slice(0,7)===month);
 function add(id:string,date:string,name:string,category:string,amountOre:number,direction:"income"|"expense",note?:string,forceGroup?:SpendingGroup){
   if(!amountOre)return;
   rows.push({id,date,name,category,label:categories.get(category)??(category==="obligation-lines"?"Obligation purchases":category==="debt-repayments"?"Debt repayments":category),group:forceGroup??spendingGroup(category,judgements),amountOre,direction,...(note?{note}:{})});
 }
 for(const t of tx){
   const role=effectiveAccountingRole(t),economic=economicAmounts(t),name=t.counterparty||t.description;
   if(economic.incomeOre)add(t.id,t.transaction_date,name,t.category,economic.incomeOre,"income");
   if(economic.expenseOre)add(t.id,t.transaction_date,name,t.category,economic.expenseOre,"expense",economic.expenseOre<0?"Refund":undefined);
   const principal=t.economic_exclusion_kind==="loan_principal"||t.economic_exclusion_kind==="debt_collector"?t.economic_excluded_ore??0:0;
   const debt=role==="debt_repayment"?t.amount_ore:role==="settlement"||role==="transfer"||role==="ignored_duplicate"?0:principal;
   if(debt)add(t.id+":debt",t.transaction_date,name,"debt-repayments",debt,"expense","Repayment, not consumption","Debt repayments");
 }
 for(const l of lines)add("line:"+l.id,l.spend_date,l.merchant,"obligation-lines",l.amount_ore,"expense","Obligation purchase · not settlement");
 const groups=WORKSPACE_GROUPS.map(name=>({name,amountOre:sumOre(rows.filter(r=>r.direction==="expense"&&r.group===name).map(r=>r.amountOre))}));
 const cats=[...new Set(rows.filter(r=>r.direction==="expense").map(r=>r.category))].map(key=>{
   const entries=rows.filter(r=>r.direction==="expense"&&r.category===key);
   return {key,label:entries[0]!.label,group:entries[0]!.group,amountOre:sumOre(entries.map(r=>r.amountOre)),count:entries.length};
 }).sort((a,b)=>b.amountOre-a.amountOre||a.key.localeCompare(b.key));
 const accounting=transactionAccountingTotals(tx,lines);
 return {month,rows:rows.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)),groups,cats,outOre:sumOre(groups.map(g=>g.amountOre)),inOre:accounting.incomeOre,trueSpendOre:accounting.trueSpendOre,transfersOre:accounting.transfersOre,transferCount:tx.filter(t=>effectiveAccountingRole(t)==="transfer").length,settlementsOre:accounting.settlementsOre,unresolvedCount:accounting.unresolvedCount};
}
export function payoffSelection(cash:number|null,items:readonly {id:string;amountOre:number}[],picked:ReadonlySet<string>){
 const selected=sumOre(items.filter(i=>picked.has(i.id)).map(i=>i.amountOre));
 return {selectedOre:selected,leftOre:cash===null?null:checkedAdd(cash,-selected)};
}
