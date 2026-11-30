import { useState } from "react";
import { Text, View } from "react-native";
import { categoryLabel, formatSek, parseSek, requireDate, upcomingOccurrences, type BillRecurrence } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, Loading, Page, useUI } from "../../components/ui";
import { useFinance } from "../../features/finance/finance";
import CategoryPicker from "../../features/finance/CategoryPicker";
import PaymentList from "../../features/finance/PaymentList";

function AddBill({ onClose }: { onClose: () => void }) {
 const {styles}=useUI();
  const { snapshot, repository, today, disabled, run } = useFinance();
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState(today);
  const [recurrence, setRecurrence] = useState<BillRecurrence>("none");
  const [category, setCategory] = useState("other");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  async function save() {
    setError("");
    try {
      if (!title.trim() || !category.trim()) throw new Error("Title and category are required.");
      const input = { title: title.trim(), amount_ore: parseSek(amount), due_date: requireDate(due),
        recurrence, category, notes: notes.trim() || null };
      if (await run(() => repository.addBill(input))) onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid bill."); }
  }
  return <Card><Text style={styles.heading}>Add bill</Text>
    <Field label="Title" value={title} onChangeText={setTitle} editable={!disabled} maxLength={500} />
    <Field label="Amount (SEK)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!disabled} />
    <Field label="First due date (YYYY-MM-DD)" value={due} onChangeText={setDue} editable={!disabled} />
    <Text style={styles.label}>Repeat: {recurrence === "none" ? "One-off" : "Monthly"}</Text>
    <View style={styles.row}>
      <Button title="One-off" secondary={recurrence !== "none"} disabled={disabled} onPress={() => setRecurrence("none")} />
      <Button title="Monthly" secondary={recurrence !== "monthly"} disabled={disabled} onPress={() => setRecurrence("monthly")} />
    </View>
    <CategoryPicker categories={snapshot?.categories ?? []} value={category} onChange={setCategory} disabled={disabled} />
    <Field label="Notes" value={notes} onChangeText={setNotes} editable={!disabled} maxLength={2000} multiline />
    <ErrorText message={error} />
    <Button title="Save bill" disabled={disabled} onPress={() => void save()} />
    <Button title="Cancel" secondary onPress={onClose} disabled={disabled} />
  </Card>;
}

export default function Bills() {
 const {styles}=useUI();
  const { snapshot, today, busy, disabled, error, refresh } = useFinance();
  const [adding, setAdding] = useState(false);
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.title}>Bills</Text>
    <ErrorText message={error} />
    {!snapshot && busy && <Loading />}
    {snapshot && <>
      {!adding && <Button title="Add bill" disabled={disabled} onPress={() => setAdding(true)} />}
      {adding && <AddBill onClose={() => setAdding(false)} />}
      <PaymentList title="Upcoming and overdue" rows={upcomingOccurrences(snapshot.bills, snapshot.transactions, today)}
        empty="No bill occurrences in the next 30 days or overdue." />
      <Text style={styles.heading}>All schedules</Text>
      {snapshot.bills.length === 0 && <Text style={styles.muted}>No bills recorded.</Text>}
      {[...snapshot.bills].sort((a, b) => a.due_date.localeCompare(b.due_date)).map((row) =>
        <Card key={row.id}><Text style={styles.heading}>{row.title}</Text>
          <Text style={styles.text}>{formatSek(row.amount_ore)}</Text>
          <Text style={styles.muted}>{row.due_date} · {row.recurrence === "monthly" ? "Monthly" : "One-off"}{row.status === "cancelled" ? " · Cancelled" : ""} · {categoryLabel(snapshot.categories, row.category)}</Text>
        </Card>)}
    </>}
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}
