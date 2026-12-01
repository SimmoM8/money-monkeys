import { useState } from "react";
import { Text, View } from "react-native";
import { filterTransactions, TRANSACTION_FILTERS, type TransactionFilter, effectiveAccountingRole, transactionAccountingTotals, categoryTotals, categoryLabel, formatSek, monthlySummary, parseSek, requireDate, shiftMonth, transactionsForMonth, type TransactionDirection } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, Loading, Page, useUI } from "../../components/ui";
import { useFinance } from "../../features/finance/finance";
import CategoryPicker from "../../features/finance/CategoryPicker";

function AddTransaction({ month, onClose }: { month: string; onClose: (date?: string) => void }) {
 const {styles}=useUI();
  const { snapshot, repository, today, disabled, run } = useFinance();
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(month === today.slice(0, 7) ? today : month + "-01");
  const [direction, setDirection] = useState<TransactionDirection>("expense");
  const [category, setCategory] = useState("other");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  async function save() {
    setError("");
    try {
      if (!description.trim() || !category.trim()) throw new Error("Description and category are required.");
      const input = { description: description.trim(), amount_ore: parseSek(amount), direction,
        transaction_date: requireDate(date), category, notes: notes.trim() || null };
      if (await run(() => repository.addTransaction(input))) onClose(input.transaction_date);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid transaction."); }
  }
  return <Card><Text style={styles.heading}>Add transaction</Text>
    <Text style={styles.muted}>For bill payments, use Bills or Overview instead to avoid double counting.</Text>
    <View style={styles.row}>
      <Button title="Income" secondary={direction !== "income"} disabled={disabled} onPress={() => setDirection("income")} />
      <Button title="Expense" secondary={direction !== "expense"} disabled={disabled} onPress={() => setDirection("expense")} />
    </View>
    <Field label="Description" value={description} onChangeText={setDescription} editable={!disabled} maxLength={500} />
    <Field label="Amount (SEK)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!disabled} />
    <Field label="Actual date (YYYY-MM-DD)" value={date} onChangeText={setDate} editable={!disabled} />
    <CategoryPicker categories={snapshot?.categories ?? []} value={category} onChange={setCategory} disabled={disabled} />
    <Field label="Notes" value={notes} onChangeText={setNotes} editable={!disabled} maxLength={2000} multiline />
    <ErrorText message={error} />
    <Button title="Save transaction" disabled={disabled} onPress={() => void save()} />
    <Button title="Cancel" secondary disabled={disabled} onPress={() => onClose()} />
  </Card>;
}

export default function CashFlow() {
 const {styles}=useUI();
  const { snapshot, today, busy, disabled, error, refresh } = useFinance();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [search,setSearch]=useState(""),[filter,setFilter]=useState<TransactionFilter>("all"),[showFilters,setShowFilters]=useState(false),[showCategories,setShowCategories]=useState(false);
  const [adding, setAdding] = useState(false);
  const summary = snapshot ? monthlySummary(snapshot.transactions, month,snapshot.obligationLines) : null;
  const rows = snapshot ? transactionsForMonth(snapshot.transactions, month) : [];
  const accounting = transactionAccountingTotals(rows,snapshot?.obligationLines.filter(l=>l.spend_date.slice(0,7)===month));
  const visible=filterTransactions(rows,search,filter);
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.muted}>MONEY ACTIVITY · SEK</Text><Text accessibilityRole="header" style={styles.title}>Transactions & cash flow</Text>
    <ErrorText message={error} />
    {!snapshot && busy && <Loading />}
    <View style={styles.row}>
      <Button title="Previous" secondary disabled={busy || adding} onPress={() => setMonth(shiftMonth(month, -1))} />
      <Text style={styles.heading}>{month}</Text>
      <Button title="Next" secondary disabled={busy || adding} onPress={() => setMonth(shiftMonth(month, 1))} />
    </View>
    {summary && <>
      <Card><Text style={styles.muted}>Income</Text><Text style={styles.amount}>{formatSek(summary.incomeOre)}</Text>
        <Text style={styles.muted}>Net spending</Text><Text style={styles.amount}>{formatSek(summary.expenseOre)}</Text>
        <Text style={styles.muted}>Economic net</Text><Text style={styles.amount}>{formatSek(summary.netOre)}</Text></Card>
      <Text style={styles.muted}>Transfers out {formatSek(accounting.transfersOre)} · Debt repayments {formatSek(accounting.debtRepaymentsOre)} · Obligation settlements {formatSek(accounting.settlementsOre)} · Obligation spend {formatSek(accounting.obligationSpendOre)} · Refunds {formatSek(accounting.refundOre)}</Text>
      {accounting.unresolvedCount>0&&<ErrorText message={accounting.unresolvedCount+" unresolved rows; totals provisional. Debits "+formatSek(accounting.unresolvedExpenseOre)+" / credits "+formatSek(accounting.unresolvedIncomeOre)+". See Review."}/>}
      <Button title={showCategories?"Hide categories":"Spending by category"} secondary onPress={()=>setShowCategories(!showCategories)}/>
      {showCategories&&categoryTotals(snapshot?.transactions ?? [], month,snapshot?.obligationLines).map((row) => <Card key={row.key}>
        <Text style={styles.heading}>{categoryLabel(snapshot?.categories ?? [], row.key)}</Text>
        <Text style={styles.text}>In {formatSek(row.incomeOre)} · Out {formatSek(row.expenseOre)}</Text>
      </Card>)}
      {!adding && <Button title="Add transaction" disabled={disabled} onPress={() => setAdding(true)} />}
      {adding && <AddTransaction month={month} onClose={(date) => { setAdding(false); if (date) setMonth(date.slice(0, 7)); }} />}
      <Text style={styles.heading}>Transactions · {visible.length} / {rows.length}</Text>
      <Field label="Search activity" value={search} onChangeText={setSearch} placeholder="Merchant, category or date" autoCapitalize="none"/>
      <Button title={"Filter: "+TRANSACTION_FILTERS.find(item=>item.value===filter)?.label} secondary onPress={()=>setShowFilters(!showFilters)}/>
      {showFilters&&<View style={styles.row}>{TRANSACTION_FILTERS.map(item=><Button key={item.value} title={item.label} secondary={filter!==item.value} onPress={()=>{setFilter(item.value);setShowFilters(false);}}/>)}</View>}
      {visible.length===0&&<Text style={styles.muted}>{rows.length?"No matching transactions.":"No transactions in this month."}</Text>}
      {visible.map((row) => <Card key={row.id}>
        <Text style={styles.heading}>{row.description}</Text>
        <Text style={styles.smallAmount}>{row.direction === "income" ? "+" : "−"}{formatSek(row.amount_ore)}</Text>
        <Text style={styles.muted}>{row.transaction_date} · {categoryLabel(snapshot?.categories ?? [], row.category)} · {effectiveAccountingRole(row).replaceAll("_"," ")}{row.reconciliation_link_id?" · Linked":""}</Text>
        {row.bill_id && <Text style={styles.muted}>Bill payment · Due {row.occurrence_date}</Text>}
      </Card>)}
    </>}
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}
