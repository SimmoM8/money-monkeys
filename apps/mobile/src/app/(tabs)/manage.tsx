import { useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { CATALOG_FIELDS, catalogDraft, parseCatalog, categoryLabel, subscriptionTotals, buildDebtLedger, workspaceJudgements, EMPTY_WORKSPACE_EXTRAS, debtUpcomingPayments, monthBounds, formatSek, type DebtLedgerItem, type FinanceSnapshot,
  type CatalogSection, type CatalogRow } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, Loading, Page, useUI } from "../../components/ui";
import { useFinance } from "../../features/finance/finance";
import CategoryPicker from "../../features/finance/CategoryPicker";
import { kr, wholeKr, shortDate, balanceText, paymentAmount, debtName, statusChip, rowTiming, nextText, upcomingText, interestText, paymentProgress, debtGroups, paidEntries, itemType, paymentType, breakdown, optionLabel } from "../../../../shared/debt-presentation";

const titles = { categories: "Categories", subscriptions: "Subscriptions", debts: "Debts", income: "Income sources" };

function Editor({ section, row, close }: { section: CatalogSection; row: CatalogRow | undefined; close: () => void }) {
 const {styles}=useUI();
  const { snapshot, repository, today, disabled, run } = useFinance();
  const [draft, setDraft] = useState(() => {
    const value=catalogDraft(section,today,row);
    if(section==="debts")for(const key of ["next-date","notice-by"])if(value[key])value[key]=value[key]!.split("-").reverse().join("/");
    return value;
  });
  const [error, setError] = useState("");
  const change = (key: string, value: string) => setDraft((old) => ({ ...old, [key]: value }));
  async function save() {
    setError("");
    try {
      const values={...draft};
      if(section==="debts")for(const key of ["next-date","notice-by"])if(values[key])values[key]=values[key]!.split("/").reverse().join("-");
      const write = parseCatalog(section, values, row);
      if (await run(async () => { await repository.saveCatalog(write, row); })) close();
    } catch (reason) { setError(section==="debts"?"Check the entered amounts and payment date.":reason instanceof Error ? reason.message : "Invalid record."); }
  }
  return <Card><Text style={styles.heading}>{row ? "Edit" : "Add"} record</Text>
    {CATALOG_FIELDS[section].filter(field=>section!=="debts"||field.key!=="evidence-ref").map((field) => field.key === "category"
      ? <CategoryPicker key={field.key} categories={snapshot?.categories ?? []} value={draft[field.key] ?? ""} disabled={disabled} onChange={(value) => change(field.key, value)} />
      : field.options ? <View key={field.key} style={{ gap: 5 }}><Text style={styles.label}>{field.label}</Text><View style={styles.row}>
        {field.options.map((value) => <Button key={value} title={section==="debts"?optionLabel(value):value} secondary={(draft[field.key]??"") !== value} disabled={disabled} onPress={() => change(field.key, value)} />)}
      </View></View>
      : <Field key={field.key} label={section==="debts"&&field.key==="next-date"?"Next payment date (DD/MM/YYYY)":section==="debts"&&field.key==="notice-by"?"Letter expected by (DD/MM/YYYY)":field.label} value={draft[field.key] ?? ""} onChangeText={(value) => change(field.key, value)}
        keyboardType={field.numeric ? "decimal-pad" : "default"} editable={!disabled} multiline={field.key === "notes"} />)}
    {row && "key" in row && <Text style={styles.muted}>Assignment key: {row.key}</Text>}
    <ErrorText message={error} /><Button title="Save" disabled={disabled} onPress={() => void save()} /><Button title="Cancel" secondary onPress={close} disabled={disabled} />
  </Card>;
}

export default function Manage() {
 const {styles,colors}=useUI();
  const { snapshot, repository, busy, disabled, error, refresh, run, today } = useFinance();
  const [section, setSection] = useState<CatalogSection>("categories");
  const [editor, setEditor] = useState<CatalogRow | "new" | null>(null);
  const rows = snapshot?.[section] ?? [];
  const subs = subscriptionTotals(snapshot?.subscriptions ?? []);
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.title}>Manage finances</Text><ErrorText message={error} />
    <View style={styles.row}>{(["categories", "subscriptions", "debts", "income"] as const).map((value) =>
      <Button key={value} title={titles[value]} secondary={section !== value} disabled={busy} onPress={() => { setSection(value); setEditor(null); }} />)}</View>
    {!snapshot && busy && <Loading />}
    {snapshot && <>
      {section === "subscriptions" && <Card><Text style={styles.muted}>Active monthly equivalent</Text><Text style={styles.amount}>{formatSek(subs.monthlyOre)}</Text><Text style={styles.muted}>Annual cost</Text><Text style={styles.amount}>{formatSek(subs.yearlyOre)}</Text></Card>}
      {section!=="debts"&&<Button title="Add record" disabled={disabled} onPress={() => setEditor("new")} /> }
      {editor && section!=="debts"&&<Editor key={section + (editor === "new" ? "new" : editor.id)} section={section} row={editor === "new" ? undefined : editor} close={() => setEditor(null)} />}
      {editor&&section==="debts"&&<Modal visible animationType="slide" onRequestClose={()=>setEditor(null)} presentationStyle="pageSheet"><ScrollView style={{backgroundColor:colors.background}} contentContainerStyle={{padding:16,paddingTop:48,paddingBottom:40}} keyboardShouldPersistTaps="handled"><Editor key={editor==="new"?"new":editor.id} section="debts" row={editor==="new"?undefined:editor} close={()=>setEditor(null)}/></ScrollView></Modal>}
      {section==="debts"&&<DebtsView snapshot={snapshot} today={today} disabled={disabled} edit={item=>{const row=snapshot.debts.find(d=>"debt:"+d.id===item.id);if(row)setEditor(row);}}/>}
      {section!=="debts"&&!rows.length&&<Text style={styles.muted}>No records yet.</Text>}
      {section!=="debts"&&rows.map((row) => <Card key={row.id}>
        {"key" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.muted}>{row.kind} · {row.key}</Text></>
          : "billing_cycle" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.text}>{formatSek(row.amount_ore)} / {row.billing_cycle === "monthly" ? "month" : "year"}</Text><Text style={styles.muted}>{row.next_renewal} · {categoryLabel(snapshot.categories, row.category)} · {row.status}</Text></>
          : "pay_day" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.text}>{formatSek(row.amount_ore)} / month</Text><Text style={styles.muted}>Pay day {row.pay_day} · {categoryLabel(snapshot.categories, row.category)} · {row.active ? "Active" : "Inactive"}</Text></>
          : <><Text style={styles.heading}>{row.creditor}</Text><Text style={styles.text}>{formatSek(row.remaining_balance_ore)} of {formatSek(row.original_amount_ore)}</Text><Text style={styles.muted}>{row.instalment_amount_ore===null?"No recorded instalment":formatSek(row.instalment_amount_ore)+" / month"}</Text>{row.notes && <Text style={styles.text}>{row.notes}</Text>}</>}
        <Button title="Edit" secondary disabled={disabled} onPress={() => setEditor(row)} />
        {!("key" in row) && <Button title="Delete" secondary disabled={disabled} onPress={() => Alert.alert("Delete record?", "Actual transactions are unchanged.", [
          { text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => void run(() => repository.deleteCatalog("billing_cycle" in row ? "subscriptions" : "pay_day" in row ? "income" : "debts", row)) },
        ])} />}
      </Card>)}
    </>}
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}

function DebtsView({snapshot,today,disabled,edit}:{snapshot:FinanceSnapshot;today:string;disabled:boolean;edit:(item:DebtLedgerItem)=>void}){
 const {styles,colors}=useUI();
 const extras={...EMPTY_WORKSPACE_EXTRAS,plans:snapshot.workspacePlans??[]};
 const judgements=workspaceJudgements(extras,today.slice(0,7));
 const data=buildDebtLedger(snapshot,judgements,today),upcoming=debtUpcomingPayments(data,snapshot,today,judgements,extras);
 const {totals}=data,paid=paidEntries(data.settled);
 const [opened,setOpened]=useState<Set<string>>(new Set());
 const [showPaid,setShowPaid]=useState(false);
 const [more,setMore]=useState<Set<string>>(new Set());
 const toggle=(id:string)=>setOpened(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const next=upcoming.payments[0];
 function debtRow(item:DebtLedgerItem){
   const open=opened.has(item.id),chip=statusChip(item.status),progress=paymentProgress(item),interest=interestText(item.interestRateBps),parts=breakdown(item);
   const name=debtName(item.label),creditor=debtName(item.creditor);
   return <View key={item.id} style={{borderBottomWidth:1,borderColor:colors.line}}>
     <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>toggle(item.id)} style={{minHeight:44,paddingVertical:12,gap:5}}>
       <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
         <Text style={[item.nextPayment.overdue?styles.error:styles.muted,{width:74}]}>{rowTiming(item)}</Text>
         <View style={styles.grow}><Text style={styles.text}>{name}</Text>{chip&&<View style={styles.chip}><Text style={styles.chipText}>{chip}</Text></View>}{creditor!==name&&<Text style={styles.muted}>{creditor}</Text>}{interest&&<Text style={styles.muted}>{interest}</Text>}</View>
         <Text style={[styles.text,{maxWidth:"32%",textAlign:"right",fontWeight:"600"}]}>{item.status==="settled"?kr(item.paidOre):balanceText(item.remainingOre)}</Text><Text style={styles.muted}>{open?"⌃":"⌄"}</Text>
       </View>
       {progress&&<View style={{gap:3,marginLeft:82}}><Text style={styles.muted}>{progress.text}</Text><View accessibilityRole="progressbar" accessibilityValue={{min:0,max:100,now:Math.round(progress.value*100)}} style={{height:4,backgroundColor:colors.line,borderRadius:2,overflow:"hidden"}}><View style={{height:4,width:`${progress.value*100}%`,backgroundColor:colors.text}}/></View></View>}
     </Pressable>
     {open&&<View style={{padding:12,gap:8,backgroundColor:colors.subtle,borderRadius:8}}>
       {parts&&<Text style={styles.text}>{parts}</Text>}
       {item.status!=="settled"&&<Text style={styles.text}>{nextText(item)}</Text>}
       {item.debtItems.length>0&&<Text style={styles.heading}>Original invoices</Text>}
       {item.debtItems.map(i=><View key={i.id} style={styles.row}><View style={styles.grow}><Text style={styles.text}>{debtName(i.label)}</Text><Text style={styles.muted}>{[itemType(i.kind),i.invoice_ref,i.due_date?shortDate(i.due_date):null].filter(Boolean).join(" · ")}</Text></View><Text style={styles.text}>{kr(i.amount_ore)}</Text></View>)}
       {item.history.length>0&&<Text style={styles.heading}>Payments</Text>}
       {item.history.map(p=><View key={p.id} style={styles.row}><View style={styles.grow}><Text style={styles.text}>{p.date?shortDate(p.date):"No date yet"}</Text><Text style={styles.muted}>{paymentType(p.kind)}{p.linkedToBank?" · From your bank":""}</Text></View><Text style={styles.text}>{kr(p.amountOre)}</Text></View>)}
       {item.caseRef&&<Text style={styles.text}>Case {item.caseRef}</Text>}
       {item.notes&&<><Button title={more.has(item.id)?"Less":"More"} secondary onPress={()=>setMore(old=>{const next=new Set(old);if(next.has(item.id))next.delete(item.id);else next.add(item.id);return next;})}/>{more.has(item.id)&&<Text style={styles.text}>{item.notes}</Text>}</>}
       {item.source==="debt"&&<Button title="Edit" secondary disabled={disabled} onPress={()=>edit(item)}/>}
     </View>}
   </View>;
 }
 return <View style={{gap:16}}>
  <Card><Text style={styles.muted}>You owe</Text><Text style={styles.amount}>{wholeKr(totals.owedOre-totals.familyOre)}</Text>{totals.familyOre>0&&<Text style={styles.muted}>plus {wholeKr(totals.familyOre)} to family</Text>}
   <View style={styles.divider}/><Text style={styles.muted}>{upcoming.payday?"Bills and debts due":"Due in this period"}</Text><Text style={styles.amount}>{wholeKr(upcoming.dueOre)}</Text>
   <Text style={styles.muted}>{upcoming.payday?"by "+shortDate(upcoming.payday):"through "+shortDate(monthBounds(today.slice(0,7)).end)}</Text>
   {upcoming.awaitingOre>0&&<Text style={styles.muted}>incl. {kr(upcoming.awaitingOre)} waiting for a letter</Text>}
   {upcoming.pendingDateOre>0&&<Text style={styles.muted}>{kr(upcoming.pendingDateOre)} waiting, date not set</Text>}
   {upcoming.unknownDue&&<Text style={styles.muted}>Some amounts not known yet</Text>}
   <View style={styles.divider}/>{totals.settledPaidOre===0&&next?<><Text style={styles.muted}>Next payment</Text><Text style={styles.amount}>{next.amountOre===null?paymentAmount(null):wholeKr(next.amountOre)}</Text><Text style={styles.muted}>{upcomingText(next)}</Text></>:<><Text style={styles.muted}>Paid so far</Text><Text style={styles.amount}>{wholeKr(totals.settledPaidOre)}</Text></>}
  </Card>
  {upcoming.payments.length>0&&<View style={{gap:8}}><Text style={styles.heading}>Next up</Text>{upcoming.payments.slice(0,3).map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityState={{expanded:opened.has(p.debtId)}} onPress={()=>setOpened(old=>new Set([...old,p.debtId]))} style={{minHeight:44,padding:12,borderWidth:1,borderColor:colors.line,borderRadius:8,backgroundColor:colors.panel}}><Text style={styles.heading}>{debtName(p.name)}</Text><Text style={p.overdue?styles.error:styles.muted}>{upcomingText(p)}{p.overdue?" · Overdue":""}</Text><Text style={styles.smallAmount}>{paymentAmount(p.amountOre)}</Text></Pressable>)}</View>}
  {debtGroups(data.items).map(g=><View key={g.name} style={{gap:4}}><View style={styles.row}><Text style={[styles.heading,styles.grow]}>{g.name}</Text><Text style={styles.muted}>{kr(g.subtotal)}{g.unknown?" + unknown":""}</Text></View>{g.rows.map(debtRow)}</View>)}
  {!data.items.length&&<Text style={styles.muted}>No outstanding debts.</Text>}
  <Button title={"Paid · "+data.settled.length+" · "+kr(totals.settledPaidOre)+" paid"} secondary onPress={()=>setShowPaid(!showPaid)}/>
  {showPaid&&<>{paid.named.map(debtRow)}{paid.earlierCount>0&&<Text style={styles.text}>Earlier payments · {paid.earlierCount} · {kr(paid.earlierPaid)}</Text>}</>}
 </View>;
}
