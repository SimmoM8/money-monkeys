import { useMemo, useState } from "react";
import { buildOverview, dueLabel, formatSek, type BillOccurrence, type FinanceRepository,
  type FinanceSnapshot } from "@money-monkeys/core";
import CashFlowChart from "./CashFlowChart";
import PaymentForm from "./PaymentForm";

type Props = {
  snapshot: FinanceSnapshot;
  repository: FinanceRepository;
  today: string;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<boolean>;
};

function DueList({ title, empty, rows, today, busy, onPay }: {
  title: string; empty: string; rows: BillOccurrence[]; today: string; busy: boolean;
  onPay: (row: BillOccurrence) => void;
}) {
  return (
    <section className="overview-panel">
      <h3>{title} <span className="muted">({rows.length})</span></h3>
      {rows.length === 0 ? <p className="muted">{empty}</p> : (
        <div className="overview-due-list">{rows.map((row) => (
          <article className="overview-due-row" key={row.bill.id + ":" + row.dueDate}>
            <div className="overview-bill-name">
              <strong>{row.bill.title}</strong>
              <p className="muted">{row.dueDate} · {dueLabel(row, today)}{row.status === "partial" ? " · Partially paid" : ""}</p>
            </div>
            <strong>{formatSek(row.remainingOre)}</strong>
            <button type="button" disabled={busy} onClick={() => onPay(row)}>Mark paid</button>
          </article>
        ))}</div>
      )}
    </section>
  );
}

export default function OverviewScreen({ snapshot, repository, today, busy, run }: Props) {
  const data = useMemo(() => buildOverview(snapshot.bills, snapshot.transactions, today), [snapshot, today]);
  const [payment, setPayment] = useState<BillOccurrence | null>(null);
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(data.month + "-01T00:00:00Z"));

  return (
    <section aria-labelledby="overview-title">
      <div className="section-heading">
        <div><h2 id="overview-title">Overview</h2><p className="muted">{monthLabel} · Swedish calendar month</p></div>
      </div>
      <div className="summary-grid overview-summary">
        <div><p>Money in</p><strong className="positive">{formatSek(data.summary.incomeOre)}</strong></div>
        <div><p>Money out</p><strong>{formatSek(data.summary.expenseOre)}</strong></div>
        <div><p>Net cash flow</p><strong className={data.summary.netOre < 0 ? "negative" : "positive"}>{formatSek(data.summary.netOre)}</strong></div>
        <div><p>Still to pay this month</p><strong>{formatSek(data.stillToPayOre)}</strong><p>Outstanding bills due this month only.</p></div>
      </div>
      {payment && <PaymentForm key={payment.bill.id + ":" + payment.dueDate}
        occurrence={payment} today={today} busy={busy} onCancel={() => setPayment(null)}
        onSave={async (amount, date) => {
          const success = await run(() => repository.recordPayment(payment, amount, date));
          if (success) setPayment(null);
          return success;
        }} />}
      <div className="overview-due-grid">
        <DueList title="Overdue bills" empty="No overdue bills." rows={data.overdue}
          today={today} busy={busy || payment !== null} onPay={setPayment} />
        <DueList title="Due in the next 7 days" empty="No outstanding bills due in the next seven days."
          rows={data.dueSoon} today={today} busy={busy || payment !== null} onPay={setPayment} />
      </div>
      <CashFlowChart history={data.history} />
    </section>
  );
}
