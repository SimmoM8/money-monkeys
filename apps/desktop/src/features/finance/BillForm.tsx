import { useState, type FormEvent } from "react";
import { parseSek, requireDate, sekInput, type Bill, type BillInsert, type BillRecurrence, type Category } from "@money-monkeys/core";

import CategorySelect from "./CategorySelect";

type Props = {
  categories: Category[];
  bill: Bill | null;
  today: string;
  hasPayments: boolean;
  busy: boolean;
  onSave: (input: BillInsert) => Promise<boolean>;
  onCancel: () => void;
};

export default function BillForm({ bill, categories, today, hasPayments, busy, onSave, onCancel }: Props) {
  const [title, setTitle] = useState(bill?.title ?? "");
  const [amount, setAmount] = useState(bill ? sekInput(bill.amount_ore) : "");
  const [date, setDate] = useState(bill?.due_date ?? today);
  const [recurrence, setRecurrence] = useState<BillRecurrence>(bill?.recurrence ?? "none");
  const [category, setCategory] = useState(bill?.category ?? "other");
  const [notes, setNotes] = useState(bill?.notes ?? "");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      if (!title.trim() || !category.trim()) throw new Error("Title and category are required.");
      await onSave({ title: title.trim(), amount_ore: parseSek(amount), due_date: requireDate(date),
        recurrence, category: category.trim(), notes: notes.trim() || null });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid bill."); }
  }

  return (
    <form className="finance-form" onSubmit={(event) => void submit(event)}>
      <h3>{bill ? "Edit bill" : "Add bill"}</h3>
      <fieldset disabled={busy}>
        <label>Title<input required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>Amount (SEK)<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>First due date<input type="date" required disabled={hasPayments} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Repeat<select disabled={hasPayments} value={recurrence} onChange={(e) => setRecurrence(e.target.value === "monthly" ? "monthly" : "none")}>
          <option value="none">One-off</option><option value="monthly">Monthly</option>
        </select></label>
        <CategorySelect categories={categories} value={category} onChange={setCategory} />
        <label>Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {hasPayments && <p className="muted">The due date and recurrence cannot change after payments are recorded. Cancel this schedule and create a new one instead. Amount edits affect all its occurrences.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="submit">Save bill</button><button type="button" className="secondary" onClick={onCancel}>Cancel</button></div>
      </fieldset>
    </form>
  );
}
