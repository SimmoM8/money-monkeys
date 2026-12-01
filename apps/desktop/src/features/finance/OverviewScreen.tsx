import { useMemo, useState } from "react";
import { buildOverview, formatSek, type BillOccurrence, type FinanceRepository,
  type FinanceSnapshot } from "@money-monkeys/core";
import CashFlowChart from "./CashFlowChart";
import PaymentForm from "./PaymentForm";
import PaydayCard from "./PaydayCard";

type Props = {
  snapshot: FinanceSnapshot;
  repository: FinanceRepository;
  today: string;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<boolean>;
};

export default function OverviewScreen({ snapshot, repository, today, busy, run }: Props) {
  const data = useMemo(() => buildOverview(snapshot.bills, snapshot.transactions, today,snapshot.obligationLines), [snapshot, today]);
  const [payment, setPayment] = useState<BillOccurrence | null>(null);
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(data.month + "-01T00:00:00Z"));

  return (
    <section aria-labelledby="overview-title">
      <div className="section-heading">
        <div><p className="eyebrow">YOUR MONEY</p><h2 id="overview-title">Overview</h2><p className="muted">{monthLabel} · Swedish calendar month</p></div>
      </div>
      <div className="summary-grid overview-summary">
        <div><p>Economic net</p><strong className={data.summary.netOre < 0 ? "negative" : "positive"}>{formatSek(data.summary.netOre)}</strong></div>
        <div><p>Income</p><strong className="positive">{formatSek(data.summary.incomeOre)}</strong></div>
        <div><p>Net spending</p><strong>{formatSek(data.summary.expenseOre)}</strong></div>
        <div><p>Still to pay this month</p><strong>{formatSek(data.stillToPayOre)}</strong><p>Outstanding bills due this month only.</p></div>
      </div>
      <p className="muted">Economic totals exclude matched transfers/repayments and duplicate entries. Check Review for unresolved flows and bank coverage.</p>
      {!!data.summary.unresolvedCount&&<p className="negative">Provisional: {data.summary.unresolvedCount} unresolved rows ({formatSek(data.summary.unresolvedExpenseOre??0)} debits / {formatSek(data.summary.unresolvedIncomeOre??0)} credits).</p>}
      {payment && <PaymentForm key={payment.bill.id + ":" + payment.dueDate}
        occurrence={payment} today={today} busy={busy} onCancel={() => setPayment(null)}
        onSave={async (amount, date) => {
          const success = await run(() => repository.recordPayment(payment, amount, date));
          if (success) setPayment(null);
          return success;
        }} />}
      <PaydayCard snapshot={snapshot} repository={repository} today={today} busy={busy} run={run}
        onPay={setPayment} paymentOpen={payment !== null} />
      <CashFlowChart history={data.history} />
    </section>
  );
}
