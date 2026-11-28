import { useState } from "react";
import MonthPicker from "./MonthPicker";
import { categoryTotals, categoryLabel, formatSek, monthlySummary, transactionsForMonth, type FinanceRepository, type FinanceSnapshot,
  type Transaction } from "@money-monkeys/core";
import TransactionForm from "./TransactionForm";

type Props = {
  snapshot: FinanceSnapshot;
  repository: FinanceRepository;
  today: string;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<boolean>;
};

export default function CashFlowScreen({ snapshot, repository, today, busy, run }: Props) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [editor, setEditor] = useState<Transaction | "new" | null>(null);
  const summary = monthlySummary(snapshot.transactions, month);
  const rows = transactionsForMonth(snapshot.transactions, month);
  const billTitles = new Map(snapshot.bills.map((bill) => [bill.id, bill.title]));

  return (
    <section aria-labelledby="cash-flow-title">
      <div className="section-heading"><div><h2 id="cash-flow-title">Monthly cash flow</h2><p className="muted">Actual money in and out, based on transaction dates.</p></div>
        <button disabled={busy} onClick={() => setEditor("new")}>Add transaction</button></div>
      <MonthPicker month={month} busy={busy} onChange={(value) => { setMonth(value); setEditor(null); }} />
      <div className="summary-grid">
        <div><p>Money in</p><strong className="positive">{formatSek(summary.incomeOre)}</strong></div>
        <div><p>Money out</p><strong>{formatSek(summary.expenseOre)}</strong></div>
        <div><p>Net cash flow</p><strong className={summary.netOre < 0 ? "negative" : "positive"}>{formatSek(summary.netOre)}</strong></div>
      </div>
      {editor && <TransactionForm key={editor === "new" ? "new" : editor.id}
        row={editor === "new" ? null : editor} snapshot={snapshot} today={month === today.slice(0, 7) ? today : month + "-01"} busy={busy}
        onCancel={() => setEditor(null)} onSave={async (input) => {
          const success = await run(() => editor === "new" ? repository.addTransaction(input) :
            repository.updateTransaction(editor, {
              description: input.description, amount_ore: input.amount_ore,
              direction: input.direction, transaction_date: input.transaction_date,
              category: input.category ?? "other", notes: input.notes ?? null,
            }));
          if (success) { setEditor(null); setMonth(input.transaction_date.slice(0, 7)); }
          return success;
        }} />}
      <h3>By category</h3>
      <div className="record-list">{categoryTotals(snapshot.transactions, month).map((row) => <article className="record" key={row.key}>
        <strong>{categoryLabel(snapshot.categories, row.key)}</strong><div><p>In {formatSek(row.incomeOre)}</p><p>Out {formatSek(row.expenseOre)}</p></div>
      </article>)}</div>
      <h3>Transactions</h3>
      {rows.length === 0 && <p className="empty">No transactions recorded for this month.</p>}
      <div className="record-list">{rows.map((row) => (
        <article className="record" key={row.id}>
          <div><h3>{row.description}</h3><p className="muted">{row.transaction_date} · {categoryLabel(snapshot.categories, row.category)} · {row.direction === "income" ? "Income" : "Expense"}</p>
            {row.bill_id && <p className="muted">Bill: {billTitles.get(row.bill_id) ?? "Linked bill"} · due {row.occurrence_date}</p>}
            {row.notes && <p>{row.notes}</p>}</div>
          <strong className={row.direction === "income" ? "positive" : ""}>{row.direction === "income" ? "+" : "−"}{formatSek(row.amount_ore)}</strong>
          <div className="actions">
            <button disabled={busy} className="secondary" onClick={() => setEditor(row)}>Edit</button>
            <button disabled={busy} className="danger secondary" onClick={() => {
              if (window.confirm(row.bill_id ? "Delete this bill payment? This also reopens the outstanding bill balance." : "Delete this transaction?")) void run(() => repository.deleteTransaction(row));
            }}>Delete</button>
          </div>
        </article>
      ))}</div>
    </section>
  );
}
