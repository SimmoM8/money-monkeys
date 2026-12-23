import { useState } from "react";
import { buildForecast, formatSek, type FinanceSnapshot, type ForecastMonth } from "@money-monkeys/core";

function ForecastChart({ rows }: { rows: ForecastMonth[] }) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.incomeOre, row.expenseOre]));
  const step = 60;
  const height = 150;
  return <figure className="forecast-chart">
    <svg viewBox={`0 0 ${rows.length * step} 184`} role="img" aria-label="Expected monthly income and expenses; exact values in the table below">
      {[0, 0.5, 1].map((fraction) => <line key={fraction} x1={0} x2={rows.length * step} y1={height * fraction} y2={height * fraction} stroke="currentColor" opacity={0.16} />)}
      {rows.map((row, i) => <g key={row.month}>
        <rect x={i * step + 10} y={height - row.incomeOre / max * height} width={18} height={row.incomeOre / max * height} fill="#568655"><title>{row.month}: income {formatSek(row.incomeOre)}</title></rect>
        <rect x={i * step + 30} y={height - row.expenseOre / max * height} width={18} height={row.expenseOre / max * height} fill="#aa7951"><title>{row.month}: expenses {formatSek(row.expenseOre)}</title></rect>
        <text x={i * step + 30} y={170} textAnchor="middle" fill="currentColor" fontSize={10}>{row.month.slice(2)}</text>
      </g>)}
    </svg>
    <figcaption className="muted"><span className="forecast-legend income" /> Income <span className="forecast-legend expenses" /> Expenses · shared scale, maximum {formatSek(max)}</figcaption>
  </figure>;
}

export default function ForecastScreen({ snapshot, today, onManageIncome }: { snapshot: FinanceSnapshot; today: string; onManageIncome: () => void }) {
  const [detail, setDetail] = useState<string | null>(null);
  let rows: ForecastMonth[];
  try { rows = buildForecast(snapshot, today); }
  catch (reason) { return <section><h2>Forecast</h2><p className="error" role="alert">{reason instanceof Error ? reason.message : "Could not calculate forecast."}</p></section>; }
  const last = rows.at(-1)!;
  const selected = rows.find((row) => row.month === detail);
  return <section>
    <div className="section-heading"><div><h2>12-month forecast</h2><p className="muted">Full calendar months · {rows[0]?.month} to {last.month}</p></div>
      <button onClick={onManageIncome}>Manage income sources</button></div>
    {!snapshot.income.some((row) => row.active) && <p className="muted">No active income sources. Add expected monthly income to make the forecast useful.</p>}
    <div className="summary-grid"><div><p>Projected cumulative savings</p><strong>{formatSek(last.cumulativeSavingsOre)}</strong></div></div>
    {[...new Set(rows.flatMap(row=>row.warnings.map(w=>w.message)))].map(message=><p className="muted" key={message}>{message}</p>)}
    <ForecastChart rows={rows} />
    <div className="forecast-table-wrap"><table className="forecast-table">
      <thead><tr>{["Month", "Certain income", "Uncertain (excluded)", "Known outflows", "Savings", "Cumulative savings"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.month}>
        <th scope="row"><button className="secondary" aria-expanded={detail === row.month} onClick={() => setDetail(detail === row.month ? null : row.month)}>{row.month}</button></th>
        <td>{formatSek(row.incomeOre)}{row.incomeUpsideOre>0?" · up to "+formatSek(row.incomeOre+row.incomeUpsideOre):""}</td><td>{formatSek(row.uncertainIncomeOre)}</td><td>{formatSek(row.expenseOre)}</td><td>{formatSek(row.savingsOre)}</td><td>{formatSek(row.cumulativeSavingsOre)}</td>
      </tr>)}</tbody>
    </table></div>
    {selected && <div><h3>{selected.month} accountant scenarios (projected savings)</h3>{selected.assumptionScenarios.map(a=><p key={a.confidence}>{a.confidence}: {formatSek(a.minProjectedOre!)} – {formatSek(a.maxProjectedOre!)}</p>)}{selected.assumptions.map(a=><p key={a.assumption_id}>{a.expected_date} · {a.name} · {a.direction} · {a.confidence} · {formatSek(a.min_amount_ore)} – {formatSek(a.max_amount_ore)}</p>)}<h3>{selected.month} planned items</h3><div className="record-list">{selected.items.map((item) => <article className="record" key={item.source + ":" + item.id + ":" + item.date}>
      <div><strong>{item.name}</strong><p className="muted">{item.date} · {item.source}{item.uncertain?" · uncertain (excluded)":""}{item.dueDateEstimated?" · date unknown; reserved now":""}</p></div><strong>{formatSek(item.amountOre)}</strong>
    </article>)}</div>{!selected.items.length && <p className="empty">No planned items.</p>}</div>}
    <p className="muted">Full months, including dates before today in the first month. Recurring bills, subscriptions, debt payments and recorded obligation commitments. Overdue obligations are included in the first month. Uncertain income and unknown invoice amounts are excluded from known totals. Other overdue bills and one-off bills are covered by the due/runway view. Avoid duplicate commitments. Cumulative savings starts at zero, not your bank balance.</p>
  </section>;
}
