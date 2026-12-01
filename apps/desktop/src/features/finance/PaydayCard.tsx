import { useState, type FormEvent } from "react";
import { balanceInput, buildDue, buildSafeToSpend, formatSek, parseCurrentBalance,
  type BillOccurrence, type DueItem, type FinanceSnapshot, type FinanceRepository } from "@money-monkeys/core";

type Props = { snapshot: FinanceSnapshot; repository: FinanceRepository; today: string;
  busy: boolean; run: (operation: () => Promise<void>) => Promise<boolean>; onPay: (row: BillOccurrence) => void; paymentOpen: boolean };

function DueRows({ items, busy, onPay }: { items: DueItem[]; busy: boolean; onPay: Props["onPay"] }) {
  return items.length ? <div className="overview-due-list">{items.map((item) =>
    <article className="overview-due-row" key={item.source + ":" + item.id + ":" + item.dueDate}>
      <div className="overview-bill-name"><strong>{item.name}</strong>
        <p className="muted">{item.dueDate} · {item.source}{item.overdue ? " · Overdue" : ""}</p></div>
      <strong>{formatSek(item.amountOre)}</strong>
      {item.source === "bill" && <button type="button" disabled={busy} onClick={() => onPay(item.occurrence)}>Mark paid</button>}
    </article>)}</div> : <p className="muted">No items due.</p>;
}

export default function PaydayCard({ snapshot, repository, today, busy, run, onPay, paymentOpen }: Props) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    try {
      const ore = parseCurrentBalance(amount);
      if (await run(async () => { await repository.setBalance(ore); })) setEditing(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid balance."); }
  }
  let safe: ReturnType<typeof buildSafeToSpend>, due: ReturnType<typeof buildDue>;
  try { safe = buildSafeToSpend(snapshot, today); due = buildDue(snapshot, today, 7); }
  catch (reason) { return <p className="error" role="alert">{reason instanceof Error ? reason.message : "Could not calculate payday."}</p>; }
  const money = (value: number | null) => value === null ? "—" : formatSek(value);
  return <>
    <section className="overview-panel">
      <div className="section-heading"><div><h3>Safe to spend</h3><p className="muted">Until next certain income</p></div>
        <button disabled={busy || paymentOpen} onClick={() => { setAmount(snapshot.balance ? balanceInput(snapshot.balance.amount_ore) : ""); setEditing(true); setError(""); }}>Set current balance</button></div>
      {editing && <form className="finance-form" onSubmit={(event) => void save(event)}>
        <label>Available balance (SEK)<input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={busy || paymentOpen} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button disabled={busy || paymentOpen} type="submit">Save snapshot</button><button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button></div>
      </form>}
      <p>Available balance: {money(safe.balance?.amount_ore ?? null)}</p>
      {safe.balance && <p className="muted">As of {new Date(safe.balance.bank_balance_at ?? safe.balance.as_of).toLocaleString("en-GB", { timeZone: "Europe/Stockholm" })} (Stockholm)</p>}
      {safe.balanceNeedsReview && <p className="negative" role="status">Balance may be outdated. Confirm the current amount before spending.</p>}
      <p className="muted">{safe.balance?.balance_source === "bank" ? "Bank snapshot. Sync again after money moves; pending activity may not be reflected." : "Manual snapshot. Link your bank for automatic balance updates."}</p>
      {safe.warnings.map(w=><p className="muted" key={w.code+":"+(w.obligationId??w.periodEnd??"")}>{w.message}</p>)}
      {safe.assumptions.map(a=><p className="muted" key={a.assumption_id}>{a.expected_date} · {a.name} · {a.direction} · {a.confidence} · {formatSek(a.min_amount_ore)} – {formatSek(a.max_amount_ore)}</p>)}
      {safe.assumptionScenarios.map(a=><p key={a.confidence}>{a.confidence} scenario, projected cash: {money(a.minProjectedOre)} – {money(a.maxProjectedOre)}</p>)}
      {!safe.payday && <p>Known 30-day commitments: {money(safe.fallbackDueOre??null)}</p>}
      {safe.payday && <>
        <p>Next payday: {safe.payday} · {safe.daysUntilPayday === 0 ? "Today" : safe.daysUntilPayday + " days away"}</p>
        <div className="summary-grid"><div><p>Reserved for due items</p><strong>{money(safe.dueOre)}</strong></div>
          <div><p>Safe to spend (estimate)</p><strong className={safe.safeToSpendOre !== null && safe.safeToSpendOre < 0 ? "negative" : ""}>{money(safe.safeToSpendOre)}</strong></div>
          <div><p>Per day</p><strong>{money(safe.perDayOre)}</strong></div></div>
        {safe.safeToSpendOre !== null && safe.safeToSpendOre < 0 && <p className="negative">Shortfall — no discretionary spending available.</p>}
        {safe.daysUntilPayday === 0 && <p className="muted">Payday is today. No daily allowance; confirm your deposit and update the balance.</p>}
        <p>Due on payday (reserved separately): {money(safe.sameDayDueOre)}</p>
        <h4>Due before payday (including overdue)</h4>
        <DueRows items={safe.items} busy={busy || paymentOpen || editing} onPay={onPay} />
      </>}
    </section>
    <section className="overview-panel">
      <h3>Due soon & overdue</h3><p className="muted">Through {due.through} · {formatSek(due.totalOre)} total</p>
      {due.warnings.map(w=><p className="muted" key={w.code+":"+(w.obligationId??w.periodEnd??"")}>{w.message}</p>)}
      <DueRows items={due.items} busy={busy || paymentOpen || editing} onPay={onPay} />
      <p className="muted">Subscriptions and debts are planned commitments. Maintain renewal dates/debt balances after paying. Check bank imports before recording any expense to avoid duplicate transactions.</p>
    </section>
  </>;
}
