import { useState, type FormEvent } from "react";
import { formatSek, parseSek, requireDate, sekInput, type BillOccurrence } from "@money-monkeys/core";

type Props = {
  occurrence: BillOccurrence;
  today: string;
  busy: boolean;
  onSave: (amount: number, date: string) => Promise<boolean>;
  onCancel: () => void;
};

export default function PaymentForm({ occurrence, today, busy, onSave, onCancel }: Props) {
  const [amount, setAmount] = useState(sekInput(occurrence.remainingOre));
  const [date, setDate] = useState(today);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const ore = parseSek(amount);
      if (ore > occurrence.remainingOre) throw new Error("Payment exceeds the outstanding amount.");
      await onSave(ore, requireDate(date));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid payment."); }
  }
  return (
    <form className="finance-form" onSubmit={(event) => void submit(event)}>
      <h3>Record payment · {occurrence.bill.title}</h3>
      <p className="muted">Due {occurrence.dueDate} · outstanding {formatSek(occurrence.remainingOre)}. This creates one expense on the actual payment date.</p>
      <fieldset disabled={busy}>
        <label>Amount paid (SEK)<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>Payment date<input required type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="submit">Record payment</button><button type="button" className="secondary" onClick={onCancel}>Cancel</button></div>
      </fieldset>
    </form>
  );
}
