import { useState } from "react";
import MonthPicker from "./MonthPicker";
import { filterTransactions, TRANSACTION_FILTERS, type TransactionFilter, effectiveAccountingRole, transactionAccountingTotals, categoryTotals, categoryLabel, formatSek, monthlySummary, transactionsForMonth, type FinanceRepository, type FinanceSnapshot,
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
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState<TransactionFilter>("all");
  const [editor, setEditor] = useState<Transaction | "new" | null>(null);
  const summary = monthlySummary(snapshot.transactions, month,snapshot.obligationLines);
  const rows = transactionsForMonth(snapshot.transactions, month);
  const accounting = transactionAccountingTotals(rows,snapshot.obligationLines.filter(l=>l.spend_date.slice(0,7)===month));
  const visible=filterTransactions(rows,search,filter);
  const billTitles = new Map(snapshot.bills.map((bill) => [bill.id, bill.title]));

  return (
    <section aria-labelledby="cash-flow-title">
      <div className="section-heading"><div><p className="eyebrow">MONEY ACTIVITY</p><h2 id="cash-flow-title">Transactions & cash flow</h2><p className="muted">Economic income and net spending by transaction date; transfers and repayments are separate.</p></div>
        <button disabled={busy} onClick={() => setEditor("new")}>Add transaction</button></div>
      <MonthPicker month={month} busy={busy} onChange={(value) => { setMonth(value); setEditor(null); }} />
      <div className="summary-grid">
        <div><p>Income</p><strong className="positive">{formatSek(summary.incomeOre)}</strong></div>
        <div><p>Net spending</p><strong>{formatSek(summary.expenseOre)}</strong></div>
        <div><p>Economic net</p><strong className={summary.netOre < 0 ? "negative" : "positive"}>{formatSek(summary.netOre)}</strong></div>
      </div>
      <p className="muted">Transfers out {formatSek(accounting.transfersOre)} · Debt repayments {formatSek(accounting.debtRepaymentsOre)} · Obligation settlements {formatSek(accounting.settlementsOre)} · Obligation spend {formatSek(accounting.obligationSpendOre)} · Refunds {formatSek(accounting.refundOre)}</p>
      {accounting.unresolvedCount>0&&<p className="negative">{accounting.unresolvedCount} unresolved rows: {formatSek(accounting.unresolvedExpenseOre)} debits / {formatSek(accounting.unresolvedIncomeOre)} credits. Totals provisional; see Review.</p>}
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
      <details className="overview-panel"><summary>Spending by category</summary>
      <div className="record-list">{categoryTotals(snapshot.transactions, month,snapshot.obligationLines).map((row) => <article className="record" key={row.key}>
        <strong>{categoryLabel(snapshot.categories, row.key)}</strong><div><p>In {formatSek(row.incomeOre)}</p><p>Out {formatSek(row.expenseOre)}</p></div>
      </article>)}</div></details>
      <div className="section-heading"><h3>Transactions <span className="count">{visible.length} / {rows.length}</span></h3></div>
      <div className="transaction-filters"><label>Search activity<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Merchant, category or date"/></label><label>Show<select value={filter} onChange={e=>setFilter(e.target.value as TransactionFilter)}>{TRANSACTION_FILTERS.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label></div>
      {visible.length===0&&<p className="empty">{rows.length?"No matching transactions. Change the search or filter.":"No transactions recorded for this month."}</p>}
      <div className="record-list">{visible.map((row) => (
        <article className="record" key={row.id}>
          <div><h3>{row.description}</h3><p className="muted">{row.transaction_date} · {categoryLabel(snapshot.categories, row.category)} · {effectiveAccountingRole(row).replaceAll("_"," ")}{row.reconciliation_link_id?" · Linked":""}</p>
            {row.bill_id && <p className="muted">Bill: {billTitles.get(row.bill_id) ?? "Linked bill"} · due {row.occurrence_date}</p>}
            {row.notes && <p>{row.notes}</p>}</div>
          <strong className={row.direction === "income" ? "positive" : ""}>{row.direction === "income" ? "+" : "−"}{formatSek(row.amount_ore)}</strong>
          {!row.bank_account_id&&!row.reconciliation_link_id&&<div className="actions">
            <button disabled={busy || !!row.bank_account_id || !!row.reconciliation_link_id} className="secondary" onClick={() => setEditor(row)}>Edit</button>
            <button disabled={busy || !!row.bank_account_id || !!row.reconciliation_link_id} className="danger secondary" onClick={() => {
              if (window.confirm(row.bill_id ? "Delete this bill payment? This also reopens the outstanding bill balance." : "Delete this transaction?")) void run(() => repository.deleteTransaction(row));
            }}>Delete</button>
          </div>}
        </article>
      ))}</div>
    </section>
  );
}
