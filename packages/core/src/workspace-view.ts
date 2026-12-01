import { effectiveAccountingRole, type AccountingRole, type ReconciliationTransaction } from "./reconciliation";
export type TransactionFilter="all"|AccountingRole|"unresolved";
export const TRANSACTION_FILTERS:readonly {value:TransactionFilter;label:string}[]=[
 {value:"all",label:"All activity"},{value:"spend",label:"Spending"},{value:"income",label:"Income"},{value:"transfer",label:"Transfers"},{value:"debt_repayment",label:"Repayments"},{value:"settlement",label:"Obligation settlements"},{value:"refund",label:"Refunds"},{value:"ignored_duplicate",label:"Duplicate evidence"},{value:"unresolved",label:"Needs review"},
];
export function filterTransactions<T extends ReconciliationTransaction>(rows:readonly T[],search:string,filter:TransactionFilter):T[]{
 const query=search.normalize("NFKC").trim().toLowerCase();
 return rows.filter(row=>(filter==="all"||effectiveAccountingRole(row)===filter)&&[row.description,row.counterparty,row.raw_description,row.category,row.transaction_date].some(value=>String(value??"").normalize("NFKC").toLowerCase().includes(query)));
}
export function prioritiseReviews<T extends {blocking:boolean;status:string;created_at:string;id:string}>(rows:readonly T[]):T[]{
 return rows.filter(row=>row.status==="open").sort((a,b)=>Number(b.blocking)-Number(a.blocking)||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
}
