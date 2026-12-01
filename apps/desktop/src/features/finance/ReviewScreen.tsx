import { useCallback, useEffect, useMemo, useState } from "react";
import { prioritiseReviews, createReconciliationRepository, formatSek, type MoneyMonkeysClient, type ReviewItem, type Transaction, type AccountingRole } from "@money-monkeys/core";

type Repo=ReturnType<typeof createReconciliationRepository>;
function ReviewRow({item,transactions,busy,onDecide}:{item:ReviewItem;transactions:Transaction[];busy:boolean;onDecide:(action:"confirm"|"reject",note:string,role?:Exclude<AccountingRole,"ignored_duplicate"|"settlement">,account?:string)=>void}){
 const [note,setNote]=useState(""),[role,setRole]=useState<Exclude<AccountingRole,"ignored_duplicate"|"settlement">|"">(""),[account,setAccount]=useState("");
 const classification=item.blocking&&!item.link_id&&item.transaction_ids.length===1;
 return <article className="record review-card"><div style={{minWidth:0,flex:1}}><div className="section-heading"><h3>{item.type.replaceAll("_"," ")}</h3><span className="state-chip" data-tone={item.blocking?"warning":"neutral"}>{item.blocking?"Needs attention":"Suggestion"}</span></div><p>{item.question}</p>
 {transactions.filter(t=>item.transaction_ids.includes(t.id)).map(t=><p key={t.id}>{t.transaction_date} · {t.description} · {formatSek(t.direction==="expense"?-t.amount_ore:t.amount_ore)}</p>)}
 <details className="review-evidence"><summary>Technical evidence</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({transactionIds:item.transaction_ids,...item.suggestion},null,2)}</pre></details>
 {classification&&<><label>Accounting role<select value={role} onChange={e=>setRole(e.target.value as typeof role)}><option value="">Select verified role</option>{["spend","income","transfer","debt_repayment","refund"].map(r=><option key={r}>{r}</option>)}</select></label>
 <label>Klarna liability account UUID (only if applicable)<input value={account} onChange={e=>setAccount(e.target.value)}/></label></>}
 <label>Evidence / decision note<textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>
 <div className="actions"><button disabled={busy||!note.trim()||(!item.link_id&&item.blocking&&item.type!=="import_gap"&&!role)} onClick={()=>onDecide("confirm",note,role||undefined,account||undefined)}>Confirm</button>
 <button className="secondary" disabled={busy||!note.trim()} onClick={()=>onDecide("reject",note)}>Reject</button></div>
 {item.blocking&&!item.link_id&&<p className="muted">For a combined or split invoice, use Grok to create/relink the complete group. Rejecting does not resolve its accounting.</p>}</div></article>;
}
export default function ReviewScreen({client,userId,today,busy,run}:{client:MoneyMonkeysClient;userId:string;today:string;busy:boolean;run:(operation:()=>Promise<void>)=>Promise<boolean>}){
 const repo=useMemo(()=>createReconciliationRepository(client,userId),[client,userId]);
 const [snapshot,setSnapshot]=useState<Awaited<ReturnType<Repo["load"]>>|null>(null);
 const [report,setReport]=useState<Awaited<ReturnType<Repo["report"]>>|null>(null);
 const [month,setMonth]=useState(today.slice(0,7)),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{const [state,totals]=await Promise.all([repo.load(),repo.report(month)]);setSnapshot(state);setReport(totals);}catch{setError("Could not load reconciliation. Check the v2.1 migration.");}finally{setLoading(false);}},[repo,month]);
 useEffect(()=>{void refresh();},[refresh]);
 async function perform(operation:()=>Promise<void>){await run(operation);await refresh();}
 const blocked=busy||loading;
 const open=prioritiseReviews(snapshot?.reviews??[]);
 return <section><div className="section-heading"><div><p className="eyebrow">DECISIONS & ACCURACY</p><h2>Review</h2><p className="muted">Verify evidence before confirming. Rejected links preserve the original entries.</p></div><div className="actions"><button disabled={blocked} onClick={()=>void perform(async()=>{await repo.run(today);})}>Run reconciliation</button><button disabled={blocked} className="secondary" onClick={()=>void refresh()}>Refresh</button></div></div>
 {error&&<p role="alert" className="error">{error}</p>}
 <details className="overview-panel"><summary>Monthly reconciliation report</summary><label>Report month<input type="month" value={month} onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))setMonth(e.target.value);}}/></label>
 {report&&<><div className="summary-grid">{([["Income",report.incomeOre],["Spend",report.spendOre],["Refunds",report.refundOre],["Transfers (out)",report.transfersOre],["Debt repayments",report.debtRepaymentsOre],["Obligation settlements",report.settlementsOre],["Obligation spending",report.obligationSpendOre],["Unresolved debits",report.unresolvedExpenseOre],["Unresolved credits",report.unresolvedIncomeOre]] as const).map(([label,amount])=><div key={label}><p>{label}</p><strong>{formatSek(amount)}</strong></div>)}</div>
 {report.issues.map(issue=><p className="negative" key={issue}>{issue}</p>)}
 {report.liabilities.map(l=><article className="record" key={l.accountId}><div><strong>{l.name}</strong><p>Observed liability {formatSek(l.observedLiabilityOre)} · Reported {l.reportedLiabilityOre===null?"Unavailable":formatSek(l.reportedLiabilityOre)}</p><p className="muted">{l.accountId} · {l.reportedAt??"No booked balance"}</p></div></article>)}</>}</details>
 <h3>Open reviews <span className="count">{open.length}</span></h3>
 {snapshot&&!open.length&&<p className="empty">All caught up. New items will appear after sync.</p>}
 {snapshot&&open.map(item=><ReviewRow key={item.id} item={item} transactions={snapshot.transactions} busy={blocked} onDecide={(action,note,role,account)=>void perform(async()=>{await repo.decide({action,note,reviewId:item.id,author:"user",...(role&&action==="confirm"?{draft:{role,...(account?{liability_account_id:account}:{})}}:{})});})}/>)}
 <details className="overview-panel"><summary>Confirmed links</summary>{snapshot?.links.filter(l=>l.status==="confirmed").map(l=><article className="record" key={l.id}><div><strong>{l.kind.replaceAll("_"," ")}</strong><p>{l.reason}</p><p className="muted">{l.id}</p></div><button className="secondary" disabled={blocked} onClick={()=>{const note=window.prompt("Why reverse this link?");if(note?.trim())void perform(async()=>{await repo.decide({action:"reject",linkId:l.id,author:"user",note});});}}>Reverse</button></article>)}</details>
 </section>;
}
