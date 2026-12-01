import { useState } from "react";
import { Text, View } from "react-native";
import { balanceInput, buildDue, buildSafeToSpend, formatSek, parseCurrentBalance, type BillOccurrence, type DueItem, type FinanceSnapshot } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, useUI } from "../../components/ui";
import { useFinance } from "./finance";
import { PaymentEditor } from "./PaymentList";

function DueRows({ items, disabled, onPay }: { items: DueItem[]; disabled: boolean; onPay: (row: BillOccurrence) => void }) {
 const {styles}=useUI();
  return <View style={{ gap: 8 }}>{!items.length && <Text style={styles.muted}>No items due.</Text>}
    {items.map((item) => <Card key={item.source + ":" + item.id + ":" + item.dueDate}>
      <Text style={styles.heading}>{item.name}</Text>
      <Text style={styles.muted}>{item.dueDate} · {item.source}{item.overdue ? " · Overdue" : ""}</Text>
      <Text style={styles.text}>{formatSek(item.amountOre)}</Text>
      {item.source === "bill" && <Button title="Mark paid / record payment" disabled={disabled} onPress={() => onPay(item.occurrence)} />}
    </Card>)}
  </View>;
}

export default function PaydayCard({ snapshot }: { snapshot: FinanceSnapshot }) {
 const {styles}=useUI();
  const { repository, today, disabled, run } = useFinance();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [payment, setPayment] = useState<BillOccurrence | null>(null);
  async function save() {
    setError("");
    try {
      const ore = parseCurrentBalance(amount);
      if (await run(async () => { await repository.setBalance(ore); })) setEditing(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid balance."); }
  }
  let safe: ReturnType<typeof buildSafeToSpend>, due: ReturnType<typeof buildDue>;
  try { safe = buildSafeToSpend(snapshot, today); due = buildDue(snapshot, today, 7); }
  catch (reason) { return <ErrorText message={reason instanceof Error ? reason.message : "Could not calculate payday."} />; }
  const money = (value: number | null) => value === null ? "—" : formatSek(value);
  return <View style={{ gap: 12 }}>
    <Card><Text style={styles.heading}>Safe to spend</Text>
      <Text style={styles.amount}>{money(safe.safeToSpendOre)}</Text>
      <Text style={styles.text}>Available balance: {money(safe.balance?.amount_ore ?? null)}</Text>
      {safe.balance && <Text style={styles.muted}>As of {new Date(safe.balance.bank_balance_at ?? safe.balance.as_of).toLocaleString("en-GB", { timeZone: "Europe/Stockholm" })} (Stockholm)</Text>}
      {safe.balanceNeedsReview && <ErrorText message="Balance may be outdated. Confirm the current amount before spending." />}
      <Text style={styles.muted}>{safe.balance?.balance_source === "bank" ? "Bank snapshot. Sync again after money moves; pending activity may not be reflected." : "Manual snapshot. Link your bank for automatic updates."}</Text>
      {!editing && <Button title="Set current balance" disabled={disabled || payment !== null} onPress={() => { setAmount(snapshot.balance ? balanceInput(snapshot.balance.amount_ore) : ""); setEditing(true); setError(""); }} />}
      {editing && <>
        <Field label="Available balance (SEK)" value={amount} onChangeText={setAmount} editable={!disabled} />
        <ErrorText message={error} /><Button title="Save snapshot" disabled={disabled} onPress={() => void save()} />
        <Button title="Cancel" secondary disabled={disabled} onPress={() => setEditing(false)} />
      </>}
      {safe.warnings.map(w=><Text style={styles.muted} key={w.code+":"+(w.obligationId??w.periodEnd??"")}>{w.message}</Text>)}
      {safe.assumptions.map(a=><Text style={styles.muted} key={a.assumption_id}>{a.expected_date} · {a.name} · {a.direction} · {a.confidence} · {formatSek(a.min_amount_ore)} – {formatSek(a.max_amount_ore)}</Text>)}
      {safe.assumptionScenarios.map(a=><Text style={styles.text} key={a.confidence}>{a.confidence} scenario, projected cash: {money(a.minProjectedOre)} – {money(a.maxProjectedOre)}</Text>)}
      {!safe.payday ? <Text style={styles.muted}>Known 30-day commitments: {money(safe.fallbackDueOre??null)}</Text> : <>
        <Text style={styles.text}>Payday: {safe.payday} · {safe.daysUntilPayday === 0 ? "Today" : safe.daysUntilPayday + " days away"}</Text>
        <Text style={styles.text}>Due before payday: {money(safe.dueOre)}</Text>
        <Text style={styles.text}>Due on payday (reserved separately): {money(safe.sameDayDueOre)}</Text>
        <Text style={styles.text}>Per day: {money(safe.perDayOre)}</Text>
        {safe.safeToSpendOre !== null && safe.safeToSpendOre < 0 && <ErrorText message="Shortfall — no discretionary spending available." />}
        {safe.daysUntilPayday === 0 && <Text style={styles.muted}>Payday today. Confirm your deposit and update the balance.</Text>}
      </>}
    </Card>
    {payment && <PaymentEditor key={payment.bill.id + ":" + payment.dueDate} row={payment} onClose={() => setPayment(null)} />}
    {safe.payday && <><Text style={styles.heading}>Due before payday (including overdue)</Text>
      <DueRows items={safe.items} disabled={disabled || editing || payment !== null} onPay={setPayment} /></>}
    <Text style={styles.heading}>Due soon & overdue</Text>
    <Text style={styles.muted}>Through {due.through} · {formatSek(due.totalOre)} total</Text>
    {due.warnings.map(w=><Text style={styles.muted} key={w.code+":"+(w.obligationId??w.periodEnd??"")}>{w.message}</Text>)}
    <DueRows items={due.items} disabled={disabled || editing || payment !== null} onPay={setPayment} />
    <Text style={styles.muted}>Subscriptions/debts: maintain renewal dates and balances after paying. Check bank imports before recording expenses to avoid duplicates.</Text>
  </View>;
}
