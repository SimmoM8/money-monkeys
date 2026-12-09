import type { Json } from "./database";
import type { PlanningInput, PlanningWarning } from "./planning";
import { checkedAdd } from "./money";

export type Confidence="certain"|"likely"|"uncertain";
export type ForecastAssumption={
 id:string;user_id:string;assumption_id:string;revision:number;name:string;direction:"inflow"|"outflow";
 expected_date:string;min_amount_ore:number;max_amount_ore:number;confidence:Confidence;rationale:string;
 evidence_ref:string;source_document_id:string|null;invoice_period_end:string|null;review_date:string;expires_on:string;
 status:"active"|"withdrawn";created_by:"grok"|"user";created_at:string;updated_at:string;
};
export type AccountantChange={id:string;user_id:string;entity_type:"transactions"|"categories"|"bills"|"subscriptions"|"debts";entity_id:string;before_data:Json;after_data:Json;rationale:string;evidence_ref:string|null;created_by:"grok"|"user";created_at:string;updated_at:string};
export type AssumptionItem=Omit<ForecastAssumption,"user_id"|"created_at"|"updated_at">;
export type Scenario={confidence:Confidence;minInflowOre:number;maxInflowOre:number;minOutflowOre:number;maxOutflowOre:number;minNetOre:number;maxNetOre:number};
export function latestAssumptions(rows:readonly ForecastAssumption[]):ForecastAssumption[]{
 const latest=new Map<string,ForecastAssumption>();
 for(const row of rows)if((latest.get(row.assumption_id)?.revision??0)<row.revision)latest.set(row.assumption_id,row);
 return [...latest.values()].sort((a,b)=>a.expected_date.localeCompare(b.expected_date)||a.assumption_id.localeCompare(b.assumption_id));
}
export function assumptionPlan(input:PlanningInput,today:string){
 const rows:AssumptionItem[]=[],warnings:PlanningWarning[]=[];
 for(const a of latestAssumptions(input.assumptions??[])){
   if(a.status!=="active")continue;
   if(a.invoice_period_end&&input.planning?.obligations.some(o=>o.kind==="klarna_monthly_invoice"&&o.period_end===a.invoice_period_end)){
     warnings.push({code:"assumption_superseded_by_fact",message:"Assumption "+a.name+" excluded: invoice evidence now exists."});continue;
   }
   if(a.expires_on<today||a.expected_date<today){
     warnings.push({code:"assumption_stale",message:"Assumption "+a.name+" is expired or its expected date has passed; excluded until the accountant reviews it.",...(a.direction==="outflow"?{unknownAmountDue:true as const}:{})});continue;
   }
   if(a.review_date<=today)warnings.push({code:"assumption_review_due",message:"Review due for assumption "+a.name+"."});
   const {user_id:_owner,created_at:_created,updated_at:_updated,...row}=a;
   rows.push(row);
 }
 return {rows,warnings};
}
/** Cumulative scenarios, not probabilities: include exactly the supplied ranges.
 * No midpoint, probability weighting, extrapolation or automatic assumption creation. */
export function assumptionScenarios(rows:readonly AssumptionItem[]):Scenario[]{
 const levels:Confidence[]=["certain","likely","uncertain"];
 return levels.map((confidence,index)=>{
   let minInflowOre=0,maxInflowOre=0,minOutflowOre=0,maxOutflowOre=0;
   for(const a of rows){
     if(levels.indexOf(a.confidence)>index)continue;
     if(a.direction==="inflow"){minInflowOre=checkedAdd(minInflowOre,a.min_amount_ore);maxInflowOre=checkedAdd(maxInflowOre,a.max_amount_ore);}
     else{minOutflowOre=checkedAdd(minOutflowOre,a.min_amount_ore);maxOutflowOre=checkedAdd(maxOutflowOre,a.max_amount_ore);}
   }
   return {confidence,minInflowOre,maxInflowOre,minOutflowOre,maxOutflowOre,minNetOre:checkedAdd(minInflowOre,-maxOutflowOre),maxNetOre:checkedAdd(maxInflowOre,-minOutflowOre)};
 });
}
export function scenarioBalances(rows:readonly AssumptionItem[],baseline:number|null){
 return assumptionScenarios(rows).map(s=>({...s,minProjectedOre:baseline===null?null:checkedAdd(baseline,s.minNetOre),maxProjectedOre:baseline===null?null:checkedAdd(baseline,s.maxNetOre)}));
}
