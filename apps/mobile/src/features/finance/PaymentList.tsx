import { useState } from "react";
import { Text, View } from "react-native";
import { dueLabel, formatSek, parseSek, requireDate, sekInput, type BillOccurrence } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, useUI } from "../../components/ui";
import { useFinance } from "./finance";

export function PaymentEditor({ row, onClose }: { row: BillOccurrence; onClose: () => void }) {
 const {styles}=useUI();
  const { repository, today, disabled, run } = useFinance();
  const [amount, setAmount] = useState(sekInput(row.remainingOre));
  const [date, setDate] = useState(today);
  const [error, setError] = useState("");
  async function save() {
    setError("");
    try {
      const ore = parseSek(amount);
      if (ore > row.remainingOre) throw new Error("Payment exceeds outstanding balance.");
      if (await run(() => repository.recordPayment(row, ore, requireDate(date)))) onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid payment."); }
  }
  return <Card><Text style={styles.heading}>Record payment · {row.bill.title}</Text>
    <Text style={styles.muted}>Due {row.dueDate}. This creates one linked expense on the actual payment date.</Text>
    <Field label="Amount paid (SEK)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!disabled} />
    <Field label="Payment date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" editable={!disabled} />
    <ErrorText message={error} />
    <Button title="Confirm payment" disabled={disabled} onPress={() => void save()} />
    <Button title="Cancel" secondary onPress={onClose} disabled={disabled} />
  </Card>;
}

export default function PaymentList({ title, rows, empty }: { title: string; rows: BillOccurrence[]; empty: string }) {
 const {styles}=useUI();
  const { today, disabled } = useFinance();
  const [selected, setSelected] = useState<BillOccurrence | null>(null);
  return <View style={{ gap: 10 }}>
    <Text style={styles.heading}>{title}</Text>
    {selected && <PaymentEditor key={selected.bill.id + selected.dueDate} row={selected} onClose={() => setSelected(null)} />}
    {!rows.length && <Text style={styles.muted}>{empty}</Text>}
    {rows.map((row) => <Card key={row.bill.id + ":" + row.dueDate}>
      <Text style={styles.heading}>{row.bill.title}</Text>
      <Text style={styles.muted}>{row.dueDate} · {dueLabel(row, today)}{row.status === "partial" ? " · Partially paid" : ""}</Text>
      <Text style={styles.text}>Outstanding: {formatSek(row.remainingOre)}</Text>
      {row.remainingOre > 0 && <Button title="Mark paid / record payment" disabled={disabled || selected !== null} onPress={() => setSelected(row)} />}
    </Card>)}
  </View>;
}
