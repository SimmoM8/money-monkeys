import { useState } from "react";
import MonthPicker from "./MonthPicker";
import { categoryLabel, buildOccurrences, dueLabel, formatSek, monthBounds, upcomingOccurrences,
  type Bill, type BillOccurrence, type FinanceRepository, type FinanceSnapshot } from "@money-monkeys/core";
import BillForm from "./BillForm";
import PaymentForm from "./PaymentForm";

type Props = {
  snapshot: FinanceSnapshot;
  repository: FinanceRepository;
  today: string;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<boolean>;
};

export default function BillsScreen({ snapshot, repository, today, busy, run }: Props) {
  const [view, setView] = useState<"upcoming" | "month" | "schedules">("upcoming");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [editor, setEditor] = useState<Bill | "new" | null>(null);
  const [payment, setPayment] = useState<BillOccurrence | null>(null);
  const bounds = monthBounds(month);
  const occurrences = view === "month"
    ? buildOccurrences(snapshot.bills, snapshot.transactions, bounds.start, bounds.end)
    : upcomingOccurrences(snapshot.bills, snapshot.transactions, today);
  const linked = (bill: Bill) => snapshot.transactions.some((row) => row.bill_id === bill.id);

  function edit(bill: Bill | "new") { setPayment(null); setEditor(bill); }
  function changeView(next: typeof view) { setView(next); setEditor(null); setPayment(null); }

  return (
    <section aria-labelledby="bills-title">
      <div className="section-heading"><div><h2 id="bills-title">Bills</h2><p className="muted">Track due dates and record payments by occurrence.</p></div>
        <button disabled={busy} onClick={() => edit("new")}>Add bill</button></div>
      <div className="actions tabs" aria-label="Bill views">
        <button type="button" aria-pressed={view === "upcoming"} onClick={() => changeView("upcoming")} disabled={busy}>Upcoming &amp; overdue</button>
        <button type="button" aria-pressed={view === "month"} onClick={() => changeView("month")} disabled={busy}>By month</button>
        <button type="button" aria-pressed={view === "schedules"} onClick={() => changeView("schedules")} disabled={busy}>All schedules</button>
      </div>
      {view === "month" && <MonthPicker month={month} busy={busy} onChange={(value) => { setMonth(value); setEditor(null); setPayment(null); }} />}
      {editor && <BillForm key={editor === "new" ? "new" : editor.id} bill={editor === "new" ? null : editor} categories={snapshot.categories}
        today={today} hasPayments={editor !== "new" && linked(editor)} busy={busy} onCancel={() => setEditor(null)}
        onSave={async (input) => {
          const success = await run(() => editor === "new" ? repository.addBill(input) :
            repository.updateBill(editor, { title: input.title, amount_ore: input.amount_ore, due_date: input.due_date,
              recurrence: input.recurrence ?? "none", category: input.category ?? "other", notes: input.notes ?? null,
              ...(editor.status === "paid" && input.recurrence === "monthly" ? { status: "pending" as const } : {}) }));
          if (success) setEditor(null);
          return success;
        }} />}
      {payment && <PaymentForm key={payment.bill.id + payment.dueDate} occurrence={payment} today={today} busy={busy}
        onCancel={() => setPayment(null)} onSave={async (amount, date) => {
          const success = await run(() => repository.recordPayment(payment, amount, date));
          if (success) setPayment(null);
          return success;
        }} />}
      {view === "schedules" ? <>
        <p className="muted">Includes future and cancelled schedules. Existing payment history is preserved when a schedule is cancelled.</p>
        {snapshot.bills.length === 0 && <p className="empty">No bills yet. Add a bill to get started.</p>}
        <div className="record-list">{[...snapshot.bills].sort((a,b) => a.due_date.localeCompare(b.due_date)).map((bill) => (
          <article className="record" key={bill.id}>
            <div><h3>{bill.title}</h3><p className="muted">{bill.due_date} · {bill.recurrence === "monthly" ? "Monthly" : "One-off"} · {categoryLabel(snapshot.categories, bill.category)}</p>
              {bill.status === "cancelled" && <p>Cancelled</p>}{bill.notes && <p>{bill.notes}</p>}</div>
            <strong>{formatSek(bill.amount_ore)}</strong>
            <div className="actions">
              <button className="secondary" disabled={busy} onClick={() => edit(bill)}>Edit</button>
              <button className="secondary" disabled={busy} onClick={() => {
                if (bill.status !== "cancelled" && !window.confirm("Cancel this schedule? It will disappear from occurrence views; payments remain in cash flow.")) return;
                void run(() => repository.updateBill(bill, { status: bill.status === "cancelled" ? "pending" : "cancelled" }));
              }}>{bill.status === "cancelled" ? "Reactivate" : "Cancel schedule"}</button>
              <button className="danger secondary" disabled={busy || linked(bill)} title={linked(bill) ? "Cancel schedules with payments instead" : "Delete bill"} onClick={() => {
                if (window.confirm("Delete this bill?")) void run(() => repository.deleteBill(bill));
              }}>Delete</button>
            </div>
          </article>
        ))}</div>
      </> : <>
        <p className="muted">{view === "upcoming" ? "All outstanding overdue bills and the next 30 days. Paid occurrences from this month remain visible." : "Occurrences for the selected calendar month. Cancelled schedules are excluded."}</p>
        {occurrences.length === 0 && <p className="empty">No bill occurrences in this view.</p>}
        <div className="record-list">{occurrences.map((row) => (
          <article className="record" key={row.bill.id + ":" + row.dueDate}>
            <div><h3>{row.bill.title}</h3><p className="muted">{row.dueDate} · {row.bill.recurrence === "monthly" ? "Monthly" : "One-off"} · {categoryLabel(snapshot.categories, row.bill.category)}</p>
              <p><span className="pill" data-tone={dueLabel(row, today)}>{dueLabel(row, today)}</span>{row.status === "partial" && " · Partially paid"}</p>
              {row.bill.status === "paid" && row.status !== "paid" && <p className="muted">Stored paid flag has no matching full expense. Record the missing payment or correct the schedule.</p>}
            </div>
            <div className="amount"><strong>{formatSek(row.bill.amount_ore)}</strong><small>Paid {formatSek(row.paidOre)} · Left {formatSek(row.remainingOre)}</small></div>
            <div className="actions">
              <button className="secondary" disabled={busy} onClick={() => edit(row.bill)}>Edit bill</button>
              {row.remainingOre > 0 && <button disabled={busy} onClick={() => { setEditor(null); setPayment(row); }}>Mark paid / record payment</button>}
              {row.payments.length > 0 && <button className="danger secondary" disabled={busy} onClick={() => {
                if (window.confirm("Mark unpaid? This deletes the recorded expenses for this occurrence and changes cash flow. Only use to correct an incorrect payment record.")) {
                  void run(() => repository.markUnpaid(row));
                }
              }}>Mark unpaid</button>}
            </div>
          </article>
        ))}</div>
      </>}
    </section>
  );
}
