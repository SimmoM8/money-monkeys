import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { prioritiseReviews, createReconciliationRepository, formatSek, shiftMonth, type ReviewItem, type Transaction, type AccountingRole } from "@money-monkeys/core";
import { useAuth } from "../../features/auth/auth";
import { useFinance } from "../../features/finance/finance";
import { Button, Card, ErrorText, Field, Page, useUI } from "../../components/ui";
type Repo=ReturnType<typeof createReconciliationRepository>;
function ReviewRow({item,transactions,disabled,decide}:{item:ReviewItem;transactions:Transaction[];disabled:boolean;decide:(action:"confirm"|"reject",note:string,role?:Exclude<AccountingRole,"ignored_duplicate"|"settlement">,account?:string)=>void}){
 const {styles}=useUI();
 const [note,setNote]=useState(""),[role,setRole]=useState<Exclude<AccountingRole,"ignored_duplicate"|"settlement">|"">(""),[account,setAccount]=useState("");
 const [evidence,setEvidence]=useState(false);
 const classification=item.blocking&&!item.link_id&&item.transaction_ids.length===1;
 return <Card><Text style={styles.heading}>{item.type.replaceAll("_"," ")}</Text><Text style={styles.text}>{item.question}</Text>
 {transactions.filter(t=>item.transaction_ids.includes(t.id)).map(t=><Text key={t.id} style={styles.text}>{t.transaction_date} · {t.description} · {formatSek(t.direction==="expense"?-t.amount_ore:t.amount_ore)}</Text>)}
 <Button title={evidence?"Hide technical evidence":"Technical evidence"} secondary onPress={()=>setEvidence(!evidence)}/>{evidence&&<Text style={styles.muted}>{JSON.stringify({transactionIds:item.transaction_ids,...item.suggestion},null,2)}</Text>}
 {classification&&<><Text style={styles.muted}>Select verified accounting role</Text><View style={styles.row}>{(["spend","income","transfer","debt_repayment","refund"] as const).map(value=><Button key={value} title={value} secondary={role!==value} disabled={disabled} onPress={()=>setRole(value)}/>)}</View><Field label="Klarna liability account UUID (if applicable)" value={account} onChangeText={setAccount} editable={!disabled}/></>}
 <Field label="Evidence / decision note" value={note} onChangeText={setNote} maxLength={2000} multiline editable={!disabled}/>
 <Button title="Confirm" disabled={disabled||!note.trim()||(!item.link_id&&item.blocking&&item.type!=="import_gap"&&!role)} onPress={()=>decide("confirm",note,role||undefined,account||undefined)}/>
 <Button title="Reject" secondary disabled={disabled||!note.trim()} onPress={()=>decide("reject",note)}/>
 {item.blocking&&!item.link_id&&<Text style={styles.muted}>Use Grok for grouped relinks. Rejecting leaves accounting unresolved.</Text>}</Card>;
}
export default function Review(){
 const {styles}=useUI();
 const {client,session}=useAuth();
 const {today,disabled,run,error:financeError}=useFinance();
 const repo=useMemo(()=>createReconciliationRepository(client,session!.user.id),[client,session?.user.id]);
 const [snapshot,setSnapshot]=useState<Awaited<ReturnType<Repo["load"]>>|null>(null),[report,setReport]=useState<Awaited<ReturnType<Repo["report"]>>|null>(null);
 const [month,setMonth]=useState(today.slice(0,7)),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{const [state,totals]=await Promise.all([repo.load(),repo.report(month)]);setSnapshot(state);setReport(totals);}catch{setError("Could not load reconciliation.");}finally{setLoading(false);}},[repo,month]);
 useEffect(()=>{void refresh();},[refresh]);
 async function perform(operation:()=>Promise<void>){await run(operation);await refresh();}
 const blocked=disabled||loading;
 const [showReport,setShowReport]=useState(false);
 const open=prioritiseReviews(snapshot?.reviews??[]);
 return <Page refresh={()=>void refresh()} refreshing={loading}><Text style={styles.muted}>DECISIONS & ACCURACY</Text><Text accessibilityRole="header" style={styles.title}>Review</Text><ErrorText message={error||financeError}/>
 <Button title="Run reconciliation" disabled={blocked} onPress={()=>void perform(async()=>{await repo.run(today);})}/>
 <Button title={showReport?"Hide monthly report":"Monthly reconciliation report"} secondary onPress={()=>setShowReport(!showReport)}/>
 {showReport&&<><View style={styles.row}><Button title="Previous" secondary disabled={blocked} onPress={()=>setMonth(shiftMonth(month,-1))}/><Text style={styles.heading}>{month}</Text><Button title="Next" secondary disabled={blocked} onPress={()=>setMonth(shiftMonth(month,1))}/></View>
 {report&&<Card>{([["Income",report.incomeOre],["Spend",report.spendOre],["Refunds",report.refundOre],["Transfers (out)",report.transfersOre],["Debt repayments",report.debtRepaymentsOre],["Obligation settlements",report.settlementsOre],["Obligation spending",report.obligationSpendOre],["Unresolved debits",report.unresolvedExpenseOre],["Unresolved credits",report.unresolvedIncomeOre]] as const).map(([label,amount])=><Text key={label} style={styles.text}>{label}: {formatSek(amount)}</Text>)}
 {report.issues.map(issue=><ErrorText key={issue} message={issue}/>)}
 {report.liabilities.map(l=><View key={l.accountId}><Text style={styles.heading}>{l.name}</Text><Text style={styles.text}>Observed liability {formatSek(l.observedLiabilityOre)} · Reported {l.reportedLiabilityOre===null?"Unavailable":formatSek(l.reportedLiabilityOre)}</Text><Text style={styles.muted}>{l.accountId}</Text></View>)}</Card>}</>}
 <Text style={styles.heading}>Open reviews · {open.length}</Text>{snapshot&&!open.length&&<Card><Text style={styles.text}>All caught up. New items will appear after sync.</Text></Card>}
 {snapshot&&open.map(item=><ReviewRow key={item.id} item={item} transactions={snapshot.transactions} disabled={blocked} decide={(action,note,role,account)=>void perform(async()=>{await repo.decide({action,note,reviewId:item.id,author:"user",...(role&&action==="confirm"?{draft:{role,...(account?{liability_account_id:account}:{})}}:{})});})}/>)}
 <Button title="Refresh" secondary disabled={blocked} onPress={()=>void refresh()}/></Page>;
}
