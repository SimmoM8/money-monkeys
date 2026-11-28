import { useState, type FormEvent } from "react";
import { formatSek, linkedPaymentLimit, validatePaymentEdit, parseSek, requireDate, sekInput, type FinanceSnapshot, type Transaction, type TransactionDirection, type TransactionInsert } from "@money-monkeys/core";

import CategorySelect from "./CategorySelect";

type Props = {
  row: Transaction | null;
  snapshot: FinanceSnapshot;
  today: string;
  busy: boolean;
  onSave: (input: TransactionInsert) => Promise<boolean>;
  onCancel: () => void;
};

export default function TransactionForm({ row, snapshot, today, busy, onSave, onCancel }: Props) {
  const [description, setDescription] = useState(row?.description ?? "");
  const [amount, setAmount] = useState(row ? sekInput(row.amount_ore) : "");
  const [direction, setDirection] = useState<TransactionDirection>(row?.direction ?? "expense");
  const [date, setDate] = useState(row?.transaction_date ?? today);
  const [category, setCategory] = useState(row?.category ?? "other");
  const [notes, setNotes] = useState(row?.notes ?? "");
  const [error, setError] = useState("");
  let limit: number | null = null;
  let limitError = "";
  try {
    if (row) limit = linkedPaymentLimit(row, snapshot.bills, snapshot.transactions);
  } catch (reason) {
    limitError = reason instanceof Error ? reason.message : "Could not verify the linked payment.";
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      if (!description.trim() || !category.trim()) throw new Error("Description and category are required.");
      if (limitError) throw new Error(limitError);
      const amountOre = parseSek(amount);
      validatePaymentEdit(amountOre, limit);
      await onSave({ description: description.trim(), amount_ore: amountOre, direction,
        transaction_date: requireDate(date), category: category.trim(), notes: notes.trim() || null });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid transaction."); }
  }

  return (
    <form className="finance-form" onSubmit={(event) => void submit(event)}>
      <h3>{row ? "Edit transaction" : "Add transaction"}</h3>
      <fieldset disabled={busy}>
        <label>Description<input required value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label>Direction<select disabled={!!row?.bill_id} value={direction} onChange={(e) => setDirection(e.target.value === "income" ? "income" : "expense")}>
          <option value="expense">Expense</option><option value="income">Income</option>
        </select></label>
        <label>Amount (SEK)<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>Actual transaction date<input required type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <CategorySelect categories={snapshot.categories} value={category} onChange={setCategory} />
        <label>Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {row?.bill_id && <p className="muted">Linked payment for {row.occurrence_date}. Editing the amount also updates that bill's outstanding balance. The link cannot be changed here.</p>}
        {!row && <p className="muted">For a bill payment, use the Bills screen instead to link the expense to its occurrence.</p>}
        {limit !== null && <p className="muted">Maximum payment: {formatSek(limit)} (bill amount less other payments for this occurrence).</p>}
        {limit === 0 && <p className="error">Other payments cover the bill. Delete this payment if it was recorded incorrectly.</p>}
        {(error || limitError) && <p className="error" role="alert">{error || limitError}</p>}
        <div className="actions"><button type="submit" disabled={!!limitError || limit === 0}>Save transaction</button><button type="button" className="secondary" onClick={onCancel}>Cancel</button></div>
      </fieldset>
    </form>
  );
}
