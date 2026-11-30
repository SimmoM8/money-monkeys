import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, Text, View } from "react-native";
import { createBankRepository, formatSek, filterSwedishBanks, bankConsentErrorMessage, type BankChoice, type Transaction, type Category, type RecurringSuggestion } from "@money-monkeys/core";
import { useAuth } from "../../features/auth/auth";
import { useFinance } from "../../features/finance/finance";
import { Button, Card, ErrorText, Field, Page, styles } from "../../components/ui";
type BankRepo=ReturnType<typeof createBankRepository>;
function ReviewRow({row,categories,disabled,save}:{row:Transaction;categories:Category[];disabled:boolean;save:(category:string,rule:boolean)=>void}){
 const [category,setCategory]=useState(row.category),[rule,setRule]=useState(false),[open,setOpen]=useState(false);
 return <Card><Text style={styles.heading}>{row.counterparty||row.description}</Text><Text style={styles.text}>{row.transaction_date} · {formatSek(row.direction==="income"?row.amount_ore:-row.amount_ore)}</Text>
 <Text style={styles.muted}>{row.raw_description}</Text>
 <Button title={categories.find(c=>c.key===category)?.name??category} secondary disabled={disabled} onPress={()=>setOpen(!open)}/>
 {open&&<View style={styles.row}>{categories.map(c=><Button key={c.id} title={c.name} secondary disabled={disabled} onPress={()=>{setCategory(c.key);setOpen(false);}}/>)}</View>}
 {row.counterparty&&<Button title={rule?"Remember rule: yes":"Remember rule: no"} secondary disabled={disabled} onPress={()=>setRule(!rule)}/>}
 <Button title="Categorise" disabled={disabled} onPress={()=>save(category,rule)}/></Card>;
}
export default function Bank(){
 const {client,session}=useAuth();
 const {today,disabled,run,error:financeError}=useFinance();
 const repo=useMemo(()=>createBankRepository(client,session!.user.id),[client,session?.user.id]);
 const [state,setState]=useState<Awaited<ReturnType<BankRepo["status"]>>|null>(null);
 const [banks,setBanks]=useState<BankChoice[] | null>(null),[review,setReview]=useState<Transaction[]>([]),[cats,setCats]=useState<Category[]>([]),[suggestions,setSuggestions]=useState<RecurringSuggestion[]>([]);
 const [bankSearch,setBankSearch]=useState("");
 const [loading,setLoading]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{const [a,b,c,d]=await Promise.all([repo.status(),repo.reviewList(),repo.categories(),repo.suggestions()]);setState(a);setReview(b);setCats(c);setSuggestions(d);}catch{setError("Could not load bank data.");}finally{setLoading(false);}},[repo]);
 useEffect(()=>{void refresh();},[refresh]);
 async function perform(operation:()=>Promise<void>){await run(operation);await refresh();}
 async function list(){setLoading(true);setError("");try{setBanks(await repo.listBanks());setBankSearch("");}catch{setError("Could not load banks. Check configuration.");}finally{setLoading(false);}}
 async function connect(name:string){setLoading(true);setError("");setMessage("");try{const result=await repo.connect(name);await Linking.openURL(result.url);setMessage("Complete consent and refresh here.");}catch(reason){setError(bankConsentErrorMessage(reason));}finally{setLoading(false);}}
 const blocked=disabled||loading;
 const visibleBanks=filterSwedishBanks(banks??[],state?.connections??[],bankSearch);
 return <Page refresh={()=>void refresh()} refreshing={loading}><Text style={styles.title}>Bank</Text><Text style={styles.muted}>Read-only Enable Banking · Sweden</Text>
 <ErrorText message={error||financeError}/>{message&&<Text style={styles.text}>{message}</Text>}
 <Button title="Connect bank / renew consent" disabled={blocked} onPress={()=>void list()}/>
 {banks!==null&&<><Text style={styles.heading}>Sweden</Text>
 <Field label="Search banks" value={bankSearch} placeholder="Search Swedish banks" autoCapitalize="none" autoCorrect={false} onChangeText={setBankSearch}/>
 {visibleBanks.map(b=><Button key={b.name} title={b.name} secondary disabled={blocked} onPress={()=>void connect(b.name)}/>)}
 {visibleBanks.length===0&&<Text style={styles.muted}>No matching Swedish banks.</Text>}</>}
 <Button title="Sync now" disabled={blocked} onPress={()=>void perform(async()=>{const result=await repo.sync();setMessage((result.reconciliation?.error||result.connections.some(c=>c.status!=="active"||c.skipped>0))?"Sync warnings — check status.":result.balanceUpdated?"Sync completed; balance updated.":"Sync completed; no complete selected balance.");})}/>
 <Text style={styles.heading}>Connections</Text>{state?.connections.map(c=><Card key={c.id}><Text style={styles.heading}>{c.aspsp_name}</Text><Text style={styles.text}>{c.status} · {c.valid_until.slice(0,10)}</Text><Text style={styles.muted}>Last sync: {c.last_synced_at??"Never"}</Text>{c.last_error&&<ErrorText message={c.last_error}/>}</Card>)}
 <Text style={styles.heading}>Accounts</Text>{state?.accounts.map(a=><Card key={a.id}><Text style={styles.heading}>{a.name} {a.iban_masked}</Text><Text style={styles.text}>{a.currency} · {a.active?"Active":"Inactive"} · {a.last_balance_ore===null?"Unavailable":formatSek(a.last_balance_ore)}</Text>
 <Button title={a.include_balance?"Included in balance":"Excluded from balance"} secondary disabled={blocked||a.currency!=="SEK"} onPress={()=>void perform(()=>repo.includeAccount(a.id,!a.include_balance))}/></Card>)}
 <Text style={styles.muted}>Include spendable accounts only, not credit limits. Sync after changing selection.</Text>
 <Text style={styles.heading}>Needs review ({review.length})</Text>{review.map(row=><ReviewRow key={row.id} row={row} categories={cats} disabled={blocked} save={(cat,rule)=>void perform(async()=>{await repo.review(row.id,cat,rule);})}/>)}
 <Text style={styles.heading}>Suggestions ({suggestions.length})</Text>{suggestions.map(s=><Card key={s.id}><Text style={styles.heading}>{s.name}</Text><Text style={styles.text}>{s.kind} · {formatSek(s.amountOre)} / {s.cycle} · {s.evidence.length} matches</Text><Button title="Accept" disabled={blocked} onPress={()=>void perform(async()=>{await repo.accept(s.id,today);})}/></Card>)}
 <Text style={styles.muted}>Check existing commitments before accepting suggestions to avoid duplicates.</Text><Button title="Refresh" secondary disabled={blocked} onPress={()=>void refresh()}/></Page>;
}
