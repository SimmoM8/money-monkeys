import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";
import { createBankRepository, formatSek, filterSwedishBanks, bankConsentErrorMessage, addableBanks, bankMark, connectionPresentation,
 type BankChoice, type Transaction, type Category, type RecurringSuggestion, type BankConnection } from "@money-monkeys/core";
import { useAuth } from "../../features/auth/auth";
import { useFinance } from "../../features/finance/finance";
import { Button, Card, ErrorText, Field, Loading, Page, useUI } from "../../components/ui";

type BankRepo=ReturnType<typeof createBankRepository>;
const dateLabel=(date:string|null|undefined)=>date?new Intl.DateTimeFormat("sv-SE",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Stockholm"}).format(new Date(date)):"Not yet synced";
function Mark({name}:{name:string}){
 const {colors}=useUI(),mark=bankMark(name);
 return <View style={{width:44,height:44,borderRadius:12,alignItems:"center",justifyContent:"center",backgroundColor:mark.brand==="handelsbanken"?"#e4edf9":mark.brand==="klarna"?"#f7d8e6":colors.subtle}}>
 <Text style={{fontWeight:"700",fontSize:20,color:mark.brand==="handelsbanken"?"#164b91":mark.brand==="klarna"?"#24202a":colors.text}}>{mark.text}</Text></View>;
}
function ReviewRow({row,categories,disabled,save}:{row:Transaction;categories:Category[];disabled:boolean;save:(category:string,rule:boolean)=>void}){
 const {styles}=useUI();
 const [category,setCategory]=useState(row.category),[rule,setRule]=useState(false),[open,setOpen]=useState(false);
 return <Card><Text style={styles.heading}>{row.counterparty||row.description}</Text><Text style={styles.muted}>{row.transaction_date} · {formatSek(row.direction==="income"?row.amount_ore:-row.amount_ore)}</Text>
 <Button title={categories.find(c=>c.key===category)?.name??category} secondary disabled={disabled} onPress={()=>setOpen(!open)}/>
 {open&&<View style={styles.row}>{categories.map(c=><Button key={c.id} title={c.name} secondary disabled={disabled} onPress={()=>{setCategory(c.key);setOpen(false);}}/>)}</View>}
 {row.counterparty&&<Button title={rule?"Remember rule: yes":"Remember rule: no"} secondary disabled={disabled} onPress={()=>setRule(!rule)}/>}
 <Button title="Categorise" disabled={disabled} onPress={()=>save(category,rule)}/></Card>;
}
export default function Bank(){
 const {styles,colors}=useUI();
 const {client,session}=useAuth();
 const {today,disabled,run,error:financeError}=useFinance();
 const repo=useMemo(()=>createBankRepository(client,session!.user.id),[client,session?.user.id]);
 const [state,setState]=useState<Awaited<ReturnType<BankRepo["status"]>>|null>(null);
 const [banks,setBanks]=useState<BankChoice[]|null>(null),[search,setSearch]=useState(""),[defaultAuth,setDefaultAuth]=useState(false);
 const [review,setReview]=useState<Transaction[]>([]),[cats,setCats]=useState<Category[]>([]),[suggestions,setSuggestions]=useState<RecurringSuggestion[]>([]);
 const [loading,setLoading]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[pending,setPending]=useState<string|null>(null);
 const [showReview,setShowReview]=useState(false),[showSuggestions,setShowSuggestions]=useState(false);
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{setState(await repo.status());}catch{setError("Could not load connections. Refresh to try again.");}
   try{const [items,categories,ideas]=await Promise.all([repo.reviewList(),repo.categories(),repo.suggestions()]);setReview(items);setCats(categories);setSuggestions(ideas);}catch{setError(previous=>previous||"Review information could not be refreshed.");}finally{setLoading(false);}
 },[repo]);
 useEffect(()=>{void refresh();},[refresh]);
 async function perform(key:string,operation:()=>Promise<void>){setPending(key);setError("");setMessage("");try{await run(operation);await refresh();}finally{setPending(null);}}
 async function list(){setLoading(true);setError("");try{setBanks(await repo.listBanks());setSearch("");}catch(reason){setError(bankConsentErrorMessage(reason));}finally{setLoading(false);}}
 async function consent(name:string,connection?:BankConnection){setPending(connection?.id??"add");setError("");setMessage("");try{
   const result=connection?await repo.renew(connection,defaultAuth):await repo.connect(name,defaultAuth);
   await Linking.openURL(result.url);setBanks(null);setMessage("Complete consent in your default browser, then refresh here.");
 }catch(reason){setError(bankConsentErrorMessage(reason));}finally{setPending(null);}}
 async function sync(id?:string){await perform(id??"all",async()=>{const result=await repo.sync(id);setMessage(result.reconciliation?.error||result.connections.some(c=>c.status!=="active"||c.skipped>0||!!c.error)?"Sync completed with warnings. Check the connection and Review.":result.balanceUpdated?"Sync complete. Available balance refreshed.":"Sync complete; some selected balances are not yet current.");});}
 const blocked=disabled||loading||pending!==null;
 const connections=state?.connections??[],connected=connections.filter(c=>!c.disconnected_at);
 const visible=filterSwedishBanks(addableBanks(banks??[],connections),connections,search);
 return <Page refresh={()=>void refresh()} refreshing={loading}>
 <Text style={styles.muted}>MONEY SOURCES · SEK</Text><Text accessibilityRole="header" style={styles.title}>Banks & accounts</Text><Text style={styles.muted}>Read-only connections. Your money stays in your bank.</Text>
 <View style={styles.row}><Button title="+ Add bank" disabled={blocked||!state} onPress={()=>void list()}/><Button title="Sync all" secondary disabled={blocked||!connected.length} onPress={()=>void sync()}/></View>
 <ErrorText message={error||financeError}/>{message&&<View style={styles.notice}><Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text></View>}
 <View style={styles.notice}><Text style={styles.heading}>Secure browser consent</Text><Text style={styles.muted}>BankID opens in your default browser. If Handelsbanken shows a blank page in Safari, temporarily set Chrome as your default browser and retry. Adding a bank does not renew another bank.</Text><Button title={defaultAuth?"Default sign-in: on":"Default sign-in: off"} secondary disabled={blocked} onPress={()=>setDefaultAuth(!defaultAuth)}/></View>
 {banks!==null&&<Card><View style={styles.row}><Text style={[styles.heading,styles.grow]}>Add bank · Sweden</Text><Button title="Close" secondary disabled={blocked} onPress={()=>setBanks(null)}/></View>
 <Field label="Search Swedish banks" value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false} placeholder="Bank name"/>
 {visible.map(b=><Pressable accessibilityRole="button" accessibilityLabel={"Connect "+b.name} accessibilityState={{disabled:blocked}} disabled={blocked} key={b.name} onPress={()=>void consent(b.name)} style={[styles.row,{paddingVertical:12,borderBottomWidth:1,borderBottomColor:colors.line}]}><Mark name={b.name}/><Text style={[styles.text,styles.grow]}>{b.name}</Text><Text style={styles.muted}>Connect →</Text></Pressable>)}
 {!visible.length&&<Text style={styles.muted}>No new Swedish banks match your search.</Text>}</Card>}
 <Text accessibilityRole="header" style={styles.heading}>Connections · {connected.length}</Text>
 {!state&&loading&&<Loading/>}{!state&&!loading&&<Text style={styles.muted}>Connection data unavailable. Refresh to try again.</Text>}
 {state&&!connections.length&&<Card><Text style={styles.heading}>Connect your first bank</Text><Text style={styles.muted}>Choose Handelsbanken, Klarna or another supported Swedish bank.</Text><Button title="Add bank" disabled={blocked} onPress={()=>void list()}/></Card>}
 {connections.map(c=>{
   const presentation=connectionPresentation(c,new Date());
   const accounts=(state?.accounts??[]).filter(a=>a.connection_id===c.id&&!a.merged_into_account_id);
   const aliases=(state?.accounts??[]).filter(a=>a.connection_id===c.id&&a.merged_into_account_id);
   const chipColor=presentation.tone==="success"?colors.positive:presentation.tone==="warning"?colors.warning:colors.muted;
   return <Card key={c.id}><View style={styles.row}><Mark name={c.aspsp_name}/><View style={styles.grow}><Text style={styles.heading}>{c.aspsp_name}</Text><Text style={styles.muted}>{accounts.filter(a=>a.active).length} active accounts · Sweden</Text></View></View>
   <View style={[styles.chip,{backgroundColor:presentation.tone==="success"?colors.accentSoft:presentation.tone==="warning"?colors.warningSoft:colors.subtle}]}><Text style={[styles.chipText,{color:chipColor}]}>{presentation.label}</Text></View>
   <Text style={styles.muted}>Last synced</Text><Text style={styles.text}>{dateLabel(c.last_synced_at)}</Text><Text style={styles.muted}>Consent expires</Text><Text style={[styles.text,presentation.renewSoon&&{color:colors.warning}]}>{dateLabel(c.valid_until)}</Text>
   {c.last_error&&<ErrorText message={c.last_error}/>}
   {accounts.map(a=><View key={a.id} style={{gap:8,borderTopWidth:1,borderTopColor:colors.line,paddingTop:12}}><Text style={styles.heading}>{a.name}</Text><Text style={styles.muted}>{a.iban_masked??a.currency} · {a.active?"Current consent":"Historical account"}</Text><Text style={styles.smallAmount}>{a.currency==="SEK"&&a.last_balance_ore!==null?formatSek(a.last_balance_ore):"—"}</Text><Text style={styles.muted}>{a.active&&a.balance_at?"As of "+dateLabel(a.balance_at):"Not current"}</Text>
   {a.reported_booked_balance_ore!=null&&a.currency==="SEK"&&<Text style={styles.muted}>Booked {formatSek(a.reported_booked_balance_ore)}</Text>}
   <Button title={a.include_balance?"Included in available cash":"Excluded from available cash"} secondary disabled={blocked||(!a.active&&!a.include_balance)||a.currency!=="SEK"||!!c.disconnected_at} onPress={()=>void perform(c.id,()=>repo.includeAccount(a.id,!a.include_balance))}/></View>)}
   {!accounts.length&&<Text style={styles.muted}>No account details available yet.</Text>}
   {!!aliases.length&&<Text style={styles.muted}>{aliases.length} historical account aliases retained; excluded from cash.</Text>}
   <View style={styles.row}><Button title={pending===c.id?"Working…":"Sync"} disabled={blocked||!presentation.canSync} onPress={()=>void sync(c.id)}/><Button title={presentation.renewLabel} secondary disabled={blocked} onPress={()=>void consent(c.aspsp_name,c)}/>{presentation.canDisconnect&&<Button title="Disconnect" secondary disabled={blocked} onPress={()=>Alert.alert("Disconnect "+c.aspsp_name+"?","Future sync stops for this bank only. All imported history is retained.",[{text:"Cancel",style:"cancel"},{text:"Disconnect",style:"destructive",onPress:()=>void perform(c.id,async()=>{const result=await repo.disconnect(c.id);setMessage(result.providerClosed===false?"Sync stopped locally. Check bank consent revocation.":"Bank disconnected. History retained.");})}])}/>}</View>
   </Card>;
 })}
 <Text style={styles.muted}>Include only spendable SEK accounts, not available credit. Refresh after changing selection.</Text>
 <Button title={showReview?"Hide uncategorised":"Uncategorised transactions · "+review.length} secondary onPress={()=>setShowReview(!showReview)}/>
 {showReview&&review.map(row=><ReviewRow key={row.id} row={row} categories={cats} disabled={blocked} save={(cat,rule)=>void perform("review",async()=>{await repo.review(row.id,cat,rule);})}/>)}
 <Button title={showSuggestions?"Hide suggestions":"Recurring suggestions · "+suggestions.length} secondary onPress={()=>setShowSuggestions(!showSuggestions)}/>
 {showSuggestions&&suggestions.map(s=><Card key={s.id}><Text style={styles.heading}>{s.name}</Text><Text style={styles.text}>{s.kind} · {formatSek(s.amountOre)} / {s.cycle}</Text><Button title="Accept" disabled={blocked} onPress={()=>void perform("suggestion",async()=>{await repo.accept(s.id,today);})}/></Card>)}
 <Button title="Refresh" secondary disabled={blocked} onPress={()=>void refresh()}/></Page>;
}
