import type { FinanceSnapshot } from "./finance-repository";
import type { BankAccount, DataRow } from "./index";
import type { DueItem } from "./payday";
import { assumptionPlan } from "./assumptions";
import { buildDue } from "./payday";
import { incomeDateForMonth, planningBalance } from "./planning";
import { monthBounds, shiftMonth, swedenToday } from "./dates";
import { checkedAdd } from "./money";
import { effectiveAccountingRole, transactionAccountingTotals } from "./reconciliation";

export const WORKSPACE_GROUPS = ["Debt repayments","Housing & bills","Subscriptions","Everyday"] as const;
export type SpendingGroup = typeof WORKSPACE_GROUPS[number];
export type ScenarioKey = "rent" | "csn" | "small";
type CommitmentStatus = "firm" | "family" | "disputed" | "unknown" | "duplicate";
type CommitmentRule = {status:CommitmentStatus; label?:string; detail?:string; duplicateOf?:string; noDueDate?:boolean; scenario?:ScenarioKey; rationale:string};
type AssumptionRule = {scenario:ScenarioKey; rationale:string};
export type OffCatalogDebt = {id:string;name:string;detail:string;remainingOre:number|null;status:"firm"|"family"|"disputed"|"unknown"};
export type WorkspaceJudgements = {offCatalog:OffCatalogDebt[];commitments:Record<string,CommitmentRule>; assumptions:Record<string,AssumptionRule>; groups:Record<string,SpendingGroup>; warnings:string[]};
export type WorkspaceExtras = {accounts:readonly Pick<BankAccount,"id"|"name"|"iban_masked">[];plans:readonly DataRow[];notes:readonly DataRow[]};
export const EMPTY_WORKSPACE_EXTRAS:WorkspaceExtras={accounts:[],plans:[],notes:[]};
export const sumOre=(values:readonly number[])=>values.reduce((total,value)=>checkedAdd(total,value),0);
const obj=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const string=(value:unknown)=>typeof value==="string"&&value.trim()?value:undefined;
const scenario=(value:unknown):value is ScenarioKey=>value==="rent"||value==="csn"||value==="small";
export function shortName(raw:string):string{
 const clean=raw.replace(/\s*\([^)]*\)/g," ").replace(/\s+/g," ").trim().replace(/^Payday\s*[·:–-]\s*/i,"");
 const rent=clean.match(/(?:^|\s)((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+rent)(?:\s*[-–·]?\s*(part\s*\d+))?/i);
 if(rent)return rent[1]!+(rent[2]?", "+rent[2].toLowerCase():"");
 const creditor=clean.match(/^(.+?)\s+(?:inkasso|invoice|faktura|ärende|collection)\b/i);
 if(creditor){const label=creditor[1]!.trim();return label[0]!.toUpperCase()+label.slice(1);}
 const label=clean.replace(/\s*[-–·:]\s*(?:invoice|faktura|ärende|hours|estimate|estimated|salary|wages|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:hours|salary|wages))\b.*$/i,"").replace(/\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:hours|salary|wages)\b.*$/i,"").replace(/\s+\d{7,}\b/g,"").trim()||raw;
 return label;
}
export function shortDetail(raw:string):string {
 const text=raw.trim();return text.length<=68&&!/\b(?:bankgiro|ärende|reference number)\b/i.test(text)?text:"";
}
const status=(value:unknown):value is CommitmentStatus=>value==="firm"||value==="family"||value==="disputed"||value==="unknown"||value==="duplicate";
function latestPlan(plans:readonly DataRow[],period:string){
 return plans.filter(p=>p.period===period&&(p.author==="grok"||p.author==="user")).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))||Number(b.version??0)-Number(a.version??0)||String(a.id).localeCompare(String(b.id)))[0];
}
/** Stored accountant presentation/relationship decisions; no inference from merchant names or notes. */
function monthlyPlan(extras:WorkspaceExtras,month?:string){
 return extras.plans.filter(p=>typeof p.period==="string"&&/^\d{4}-\d{2}$/.test(p.period)&&(p.author==="grok"||p.author==="user")&&(!month||p.period<=month)).sort((a,b)=>String(b.period).localeCompare(String(a.period))||String(b.updated_at).localeCompare(String(a.updated_at))||Number(b.version??0)-Number(a.version??0))[0];
}
function readOffCatalog(value:unknown,warnings:string[]):OffCatalogDebt[]{
 const entries=Array.isArray(value)?value.map((v,i)=>[String(i),v] as const):Object.entries(obj(value));
 const result:OffCatalogDebt[]=[];
 for(const [key,value] of entries){
   const row=obj(value),name=string(row.name)??string(row.creditor)??string(row.label)??string(row.lender)??string(row.title)??(!/^\d+$/.test(key)?key:undefined);
   if(!name){warnings.push("An off-catalog debt has no readable name; review the stored plan.");continue;}
   const detail=string(row.notes)??string(row.note)??string(row.detail)??string(row.rationale)??string(row.description)??"";
   const kind=[row.status,row.kind,row.type,row.category,row.classification,row.confidence].filter(v=>typeof v==="string").join(" ").toLowerCase();
   const context=kind+" "+detail.toLowerCase();
   let remainingOre:number|null=null;
   for(const k of ["remaining_ore","remainingOre","remainingBalanceOre","remaining_balance_ore","balance_ore","balanceOre","amount_ore","amountOre","total_ore","totalOre","owedOre","principalOre","outstandingOre","outstanding_ore","balanceRemainingOre"]){const v=row[k];if(typeof v==="number"&&Number.isSafeInteger(v)&&v>=0){remainingOre=v;break;}}
   if(remainingOre===null)for(const k of ["remainingSek","remaining_sek","balanceSek","balance_sek","amountSek","amount_sek","totalSek","total_sek","owedSek","principalSek","outstandingSek","outstanding_sek","remainingBalanceSek","amount","balance","remaining","total"]){
     const v=row[k];if((["amount","balance","remaining","total"].includes(k))&&!(row.currency==="SEK"||row.unit==="SEK"||typeof v==="string"&&/kr|SEK/i.test(v)))continue;
     const clean=String(v??"").replace(/\s|kr|SEK/gi,"").replace(",",".");if(!/^\d+(?:\.\d{1,2})?$/.test(clean))continue;
     const [whole,fraction=""]=clean.split("."),n=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,"0"));if(n<=BigInt(Number.MAX_SAFE_INTEGER)){remainingOre=Number(n);break;}
   }
   const state=row.family===true||row.isFamily===true||/\bfamily\b|\bprivate loan\b/.test(context)?"family":/disput|on hold|contested/.test(kind)||row.disputed===true?"disputed":remainingOre===null||/unknown|estimated|uncertain/.test(kind)?"unknown":"firm";
   if(remainingOre===null)warnings.push("Off-catalog balance unavailable for "+shortName(name)+". Supply an explicit integer öre or SEK amount.");
   result.push({id:"off:"+String(row.id??key),name:shortName(name),detail,remainingOre,status:state});
 }
 return result;
}
export function workspaceJudgements(extras:WorkspaceExtras,month?:string):WorkspaceJudgements{
 const monthly=obj(monthlyPlan(extras,month)?.payload);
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
 const offCatalog=readOffCatalog(payload.offCatalogDebts??monthly.offCatalogDebts,warnings);
 return {offCatalog,commitments,assumptions,groups,warnings};
}
export function workspaceNote(extras:WorkspaceExtras,page:string,month?:string){
 const plan=latestPlan(extras.plans,"workspace:"+page+(month?":"+month:""))??latestPlan(extras.plans,"workspace:"+page);
 const note=extras.notes.filter(n=>n.author==="grok"&&n.entity_id===null&&n.entity_type===null).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)))[0];
 const relevant=monthlyPlan(extras,month);
 const pageNote=obj(obj(relevant?.payload).notes)[page]??obj(relevant?.payload)[page+"Note"]??obj(obj(relevant?.payload).accountantNotes)[page];
 if(!plan&&typeof pageNote==="string"&&pageNote.trim())return {body:pageNote,updatedAt:String(relevant?.updated_at)};
 const row=plan??relevant??note;
 return row&&typeof row.body==="string"&&row.body.trim()?{body:row.body,updatedAt:String(row.updated_at)}:null;
}
export type WorkspaceDebt={id:string;name:string;detail:string;remainingOre:number;paidOre:number;dueOre:number;date:string|null;status:CommitmentStatus;source:"bill"|"debt"|"obligation"|"off";items:DueItem[];rationale?:string};
const commitmentId=(item:DueItem)=>item.source+":"+item.id;
function obligationName(snapshot:FinanceSnapshot,id:string,kind:string,period:string|null){
 const purchases=snapshot.obligationRecords?.lines?.filter(l=>l.obligation_id===id&&l.kind==="purchase"&&l.amount_ore>0)??[];
 const candidates=purchases.length?purchases:snapshot.obligationLines.filter(l=>l.obligation_id===id&&l.amount_ore>0);
 const merchants=[...new Set(candidates.map(l=>shortName(l.merchant)).filter(n=>n&&!/^klarna$/i.test(n)))];
 const record=snapshot.obligationRecords?.obligations?.find(o=>o.id===id);
 const noteMerchant=record?.note.match(/(?:merchant|retailer|store|purchase from)\s*[:=]?\s*([^.;\n,()]+)/i)?.[1]?.trim();
 if(kind==="klarna_payment_plan"&&merchants.length===0&&noteMerchant)return shortName(noteMerchant)+" payment plan";
 return kind==="klarna_monthly_invoice"?"Klarna invoice "+(period??"").slice(0,7):merchants.length===1?merchants[0]!+(kind==="klarna_payment_plan"?" payment plan":""):kind==="klarna_payment_plan"?(merchants.length?merchants.join(" / ")+" plan":"Klarna plan · "+id.slice(0,6)):"Klarna purchase";
}
export function workspaceCommitments(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements){
 const monthEnd=monthBounds(today.slice(0,7)).end;
 const horizon=through>monthEnd?through:monthEnd;
 const raw=buildDue(snapshot,today,Math.max(0,Math.round((Date.parse(horizon)-Date.parse(today))/86400000)));
 const obligations=(snapshot.planning?.obligations??[]).filter(o=>o.status==="open"||o.status==="partial");
 const firmCandidates=new Set([...snapshot.debts.filter(d=>d.remaining_balance_ore>0).map(d=>"debt:"+d.id),...obligations.map(o=>"obligation:"+o.id),...raw.items.filter(i=>i.source==="bill").map(i=>"bill:"+i.id)]);
 const rules={...judgements.commitments};
 // Recognise the accountant's explicit evidence reference in legacy debt notes.
 for(const d of snapshot.debts.filter(d=>d.remaining_balance_ore>0)){
   const ref=d.notes?.match(/same (?:underlying )?(?:debt|claim) as (?:the )?(?:open )?(?:klarna )?obligation\s+([0-9a-f-]{8,36})\b/i)?.[1];
   const matched=ref?obligations.filter(o=>o.id.toLowerCase().startsWith(ref.toLowerCase())):[];
   if(matched.length===1&&!rules["obligation:"+matched[0]!.id])rules["obligation:"+matched[0]!.id]={status:"duplicate",duplicateOf:"debt:"+d.id,rationale:"Accountant debt note explicitly references the same obligation: "+d.notes};
 }
 for(const b of snapshot.bills){
   const id="bill:"+b.id;
   if(!rules[id]&&/\brent\b.*\bpart\s*1\b/i.test(b.title)&&/\bagreed now\b|\bno fixed date\b|\bno reminder\b/i.test(b.title+" "+(b.notes??"")))rules[id]={status:"firm",scenario:"rent",rationale:"Accountant records the first rent payment as agreed now without a fixed date."};
 }
 const warnings=[...judgements.warnings,...raw.warnings.filter(w=>!w.obligationId||rules["obligation:"+w.obligationId]?.status!=="duplicate").map(w=>w.message)];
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
   const conditionalRent=/rent, part 2/i.test(shortName(name))&&/when CSN pays|until CSN pays|after CSN/i.test(detail);
   debtRows.push({id,source,name:rule?.label??shortName(name),detail:rule?.detail??detail,remainingOre,paidOre,dueOre:conditionalRent?0:Math.min(remainingOre,sumOre(scheduled.filter(i=>i.dueDate<=monthEnd).map(i=>i.amountOre))),date:scheduled[0]?.dueDate??null,status:kind,items:scheduled,...(rule?.rationale?{rationale:rule.rationale}:{})});
 };
 for(const d of snapshot.debts)add("debt:"+d.id,"debt",string(obj(d.metadata).short_label)??string(obj(d.metadata).display_name)??d.creditor,d.notes??"Recorded debt",d.remaining_balance_ore,Math.max(0,d.original_amount_ore-d.remaining_balance_ore),items.filter(i=>i.source==="debt"&&i.id===d.id));
 for(const o of obligations){
   const paid=sumOre((snapshot.planning?.settlements??[]).filter(s=>s.obligation_id===o.id).map(s=>s.amount_ore));
   add("obligation:"+o.id,"obligation",obligationName(snapshot,o.id,o.kind,o.period_end),snapshot.obligationRecords?.obligations?.find(row=>row.id===o.id)?.note??(o.kind==="klarna_payment_plan"?"Payment plan":"Recorded obligation"),Math.max(0,o.total_ore-paid),paid,items.filter(i=>i.source==="obligation"&&i.id===o.id));
 }
 // A future recurring bill is a forecast commitment, not an already outstanding debt.
 for(const b of snapshot.bills){
   const related=items.filter(i=>i.source==="bill"&&i.id===b.id&&i.dueDate<=today);
   const oneOff=items.filter(i=>i.source==="bill"&&i.id===b.id&&b.recurrence==="none"&&i.dueDate<=monthEnd);
   const owing=related.length?related:oneOff;
   add("bill:"+b.id,"bill",string(obj(b.metadata).short_label)??string(obj(b.metadata).display_name)??b.title,b.notes??"Unpaid bill",sumOre(owing.map(i=>i.amountOre)),sumOre(owing.map(i=>i.source==="bill"?i.occurrence.paidOre:0)),owing);
 }
 for(const d of judgements.offCatalog){
   if(d.remainingOre===null||d.remainingOre===0)continue;
   if(debtRows.some(r=>r.name.toLowerCase()===d.name.toLowerCase())){warnings.push("Off-catalog debt also exists in the catalogue: "+d.name+". Catalogue record retained; review the relationship.");continue;}
   debtRows.push({id:d.id,name:d.name,detail:d.detail,remainingOre:d.remainingOre,paidOre:0,dueOre:0,date:null,status:d.status,source:"off",items:[]});
 }
 const firm=debtRows.filter(d=>d.status==="firm"),family=debtRows.filter(d=>d.status==="family"),excluded=debtRows.filter(d=>d.status!=="firm"&&d.status!=="family");
 if(obligations.length&&(snapshot.debts.length||snapshot.bills.length))warnings.push("Recorded debts, bills and obligations may overlap. Only explicit, valid duplicate relationships are removed. Review unlinked records before relying on the total.");
 return {items:retained,firm,family,excluded,rules,offCatalog:judgements.offCatalog,warnings:[...new Set(warnings)],totalOre:sumOre(firm.map(d=>d.remainingOre))};
}

export type WorkspaceEvent={id:string;date:string;name:string;detail:string;tag:string;amountOre:number;minOre:number;maxOre:number;source:DueItem["source"]|"income"|"assumption";due?:DueItem;scenario?:ScenarioKey};
export type WorkspacePoint=WorkspaceEvent&{afterOre:number|null};
export type WorkspaceForecast={cashOre:number|null;balanceStale:boolean;events:WorkspaceEvent[];points:WorkspacePoint[];payday:string|null;paydayOre:number|null;afterPaydayOre:number|null;lowestBeforePaydayOre:number|null;endOre:number|null;dueMinOre:number;dueMaxOre:number;scenarios:Record<ScenarioKey,{minOre:number;maxOre:number;count:number}>;warnings:string[];commitments:ReturnType<typeof workspaceCommitments>;accounts:{name:string;amountOre:number|null}[]};
export function runningBalance(cash:number|null,events:readonly WorkspaceEvent[]):WorkspacePoint[]{
 let afterOre=cash;
 return [...events].sort((a,b)=>a.date.localeCompare(b.date)||Number(a.amountOre>0)-Number(b.amountOre>0)||(a.due?.dueDate??a.date).localeCompare(b.due?.dueDate??b.date)||a.id.localeCompare(b.id)).map(e=>{afterOre=afterOre===null?null:checkedAdd(afterOre,e.amountOre);return {...e,afterOre};});
}
export function workspaceForecast(snapshot:FinanceSnapshot,today:string,through:string,judgements:WorkspaceJudgements,extras:WorkspaceExtras,options:{rent:boolean;csn:boolean;small:boolean}):WorkspaceForecast{
 const commitments=workspaceCommitments(snapshot,today,through,judgements),plan=assumptionPlan(snapshot,today),balance=planningBalance(snapshot,today);
 const cashOre=balance?.amount_ore??null;
 const balanceStale=!balance||balance.bank_balance_stale===true||swedenToday(new Date(balance.bank_balance_at??balance.as_of))!==today;
 const events:WorkspaceEvent[]=[],optional:WorkspaceEvent[]=[],unselectedOutflows:WorkspaceEvent[]=[];
 const warnings=[...commitments.warnings,...plan.warnings.map(w=>w.message)];
 function add(e:WorkspaceEvent){if(e.scenario)optional.push(e);else events.push(e);}
 for(const i of commitments.items){
   const rule=commitments.rules[commitmentId(i)],scenario=rule?.scenario??(i.source==="subscription"?"small":undefined);
   const debt=commitments.firm.find(d=>d.id===commitmentId(i));
   add({id:commitmentId(i)+":"+i.dueDate,date:scenario==="rent"?today:i.dueDate<today?today:i.dueDate,name:rule?.label??debt?.name??shortName(i.name),detail:rule?.detail??(i.source==="bill"?[i.name,i.occurrence.bill.notes].filter(Boolean).join(" · "):[i.name,debt?.detail].filter(Boolean).join(" · ")),tag:i.source==="debt"?"collector":i.source==="obligation"&&/plan/i.test(debt?.name??"")?"plan":/rent/i.test(i.name)?"rent":"",source:i.source,amountOre:-i.amountOre,minOre:i.amountOre,maxOre:i.amountOre,due:i,...(scenario?{scenario}:{})});
 }
 for(let month=today.slice(0,7);month<=through.slice(0,7);month=shiftMonth(month,1)){
   for(const s of snapshot.income){
     const date=incomeDateForMonth(s,month);if(!date||date<today||date>through)continue;
     if(s.uncertain){warnings.push("Uncertain income excluded from scheduled cash: "+s.name+". Use a dated accountant assumption for a scenario.");continue;}
     add({id:"income:"+s.id+":"+date,date,name:"Payday · "+shortName(s.name),detail:s.name,tag:"income",source:"income",amountOre:s.amount_ore,minOre:s.amount_ore,maxOre:s.amount_ore});
   }
   if(shiftMonth(month,1)===month)break;
 }
 for(const a of plan.rows.filter(a=>a.expected_date<=through)){
   const rule=judgements.assumptions[a.assumption_id];
   // An explicit CSN inflow assumption can be displayed as a CSN range without inventing a value.
   const scenario=rule?.scenario??(a.direction==="outflow"&&a.min_amount_ore!==a.max_amount_ore?"small":undefined)??(a.direction==="inflow"&&a.confidence!=="certain"&&/\bcsn\b/i.test(a.name)?"csn":undefined);
   const e:WorkspaceEvent={id:"assumption:"+a.assumption_id,date:a.expected_date,name:shortName(a.name),detail:a.name+" · "+a.confidence+" · "+a.rationale,tag:a.direction==="inflow"?"income":"",source:"assumption",amountOre:a.direction==="inflow"?a.min_amount_ore:-a.max_amount_ore,minOre:a.min_amount_ore,maxOre:a.max_amount_ore,...(scenario?{scenario}:{})};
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
/** Cash activity is distinct from economic consumption. Use each cash-side movement once;
 * credit-account mirrors and obligation purchase lines are not additional bank payments. */
export function workspaceSpending(snapshot:FinanceSnapshot,month:string,judgements:WorkspaceJudgements){
 const rows:SpendingRow[]=[];
 const categories=new Map(snapshot.categories.map(c=>[c.key,c.name]));
 const tx=snapshot.transactions.filter(t=>t.transaction_date.slice(0,7)===month);
 const lines=snapshot.obligationLines.filter(l=>l.spend_date.slice(0,7)===month);
 const isTransfer=(t:FinanceSnapshot["transactions"][number])=>effectiveAccountingRole(t)==="transfer"||t.category.trim().toLowerCase()==="transfers";
 const accounts=snapshot.planning?.accounts??[];
 const cashSide=(t:FinanceSnapshot["transactions"][number])=>{
   if(!t.bank_account_id)return true;
   const account=accounts.find(a=>a.id===t.bank_account_id);
   return !account||(account.include_balance&&account.currency==="SEK"&&!account.merged_into_account_id);
 };
 const cashRows=tx.filter(t=>cashSide(t)&&effectiveAccountingRole(t)!=="ignored_duplicate");
 const transfers=cashRows.filter(isTransfer);
 for(const t of cashRows){
   if(isTransfer(t)||t.booking_status==="PDNG")continue;
   const role=effectiveAccountingRole(t);
   const categoryLabel=categories.get(t.category)??t.category;
   const repayment=t.direction==="expense"&&(role==="settlement"||role==="debt_repayment"||t.economic_exclusion_kind==="loan_principal"||t.economic_exclusion_kind==="debt_collector"||t.economic_exclusion_kind==="klarna_invoice_mirror"||/debt|loan repayment/i.test(t.category+" "+categoryLabel));
   const category=repayment?"debt-repayments":t.category;
   const label=repayment?"Debt repayments":categoryLabel;
   const group=repayment?"Debt repayments":judgements.groups[category]??(/phone|internet|electric|utilities|housing|rent/i.test(category+" "+label)?"Housing & bills":/subscription/i.test(category+" "+label)?"Subscriptions":spendingGroup(category,judgements));
   const storedLabel=string(obj(t.metadata).display_name)??string(obj(t.metadata).merchant);
   const name=storedLabel??shortName(t.counterparty||t.description);
   rows.push({id:t.id,date:t.transaction_date,name,category,label,group,amountOre:t.amount_ore,direction:t.direction});
 }
 const groups=WORKSPACE_GROUPS.map(name=>({name,amountOre:sumOre(rows.filter(r=>r.direction==="expense"&&r.group===name).map(r=>r.amountOre))}));
 const cats=[...new Set(rows.filter(r=>r.direction==="expense").map(r=>r.category))].map(key=>{
   const entries=rows.filter(r=>r.direction==="expense"&&r.category===key);
   return {key,label:entries[0]!.label,group:entries[0]!.group,amountOre:sumOre(entries.map(r=>r.amountOre)),count:entries.length};
 }).sort((a,b)=>b.amountOre-a.amountOre||a.key.localeCompare(b.key));
 const accounting=transactionAccountingTotals(tx.filter(t=>!isTransfer(t)),lines);
 return {month,rows:rows.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)),groups,cats,outOre:sumOre(groups.map(g=>g.amountOre)),inOre:sumOre(rows.filter(r=>r.direction==="income").map(r=>r.amountOre)),trueSpendOre:accounting.trueSpendOre,transfersOre:sumOre(transfers.filter(t=>t.direction==="expense").map(t=>t.amount_ore)),transferCount:transfers.length,settlementsOre:accounting.settlementsOre,unresolvedCount:accounting.unresolvedCount};
}

export function payoffSelection(cash:number|null,items:readonly {id:string;amountOre:number}[],picked:ReadonlySet<string>){
 const selected=sumOre(items.filter(i=>picked.has(i.id)).map(i=>i.amountOre));
 return {selectedOre:selected,leftOre:cash===null?null:checkedAdd(cash,-selected)};
}
