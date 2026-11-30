import { formatSek, type MonthlyCashFlow } from "@money-monkeys/core";

type Props = { history: readonly MonthlyCashFlow[] };

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en", { month: "short", year: "2-digit", timeZone: "UTC" })
    .format(new Date(month + "-01T00:00:00Z"));
}

export default function CashFlowChart({ history }: Props) {
  const max = Math.max(0, ...history.flatMap((row) => [row.incomeOre, row.expenseOre]));
  const min = Math.min(0, ...history.map(row=>row.expenseOre));
  const scale = max-min || 1;
  const height = 120;
  const baseline = max/scale*height;
  const width = 600;
  const gap = width / Math.max(1, history.length);
  return (
    <section className="overview-panel" aria-labelledby="history-title">
      <div className="section-heading">
        <div><h3 id="history-title">Income vs net spending</h3><p className="muted">Last six calendar months. Negative spending represents net refunds; check Review for incomplete coverage.</p></div>
        <div className="chart-legend"><span><i className="chart-income" /> Income</span><span><i className="chart-expense" /> Net spending</span></div>
      </div>
      {max === 0 && min === 0 && <p className="muted">No transactions recorded in this period.</p>}
      <p className="chart-scale muted">{formatSek(max)}</p>
      <svg className="cash-flow-chart" viewBox="0 0 600 154" role="img"
        aria-label="Grouped income and expense bars. Exact amounts are listed below.">
        <line x1="0" x2={width} y1="0" y2="0" className="chart-gridline" />
        <line x1="0" x2={width} y1={height / 2} y2={height / 2} className="chart-gridline" />
        <line x1="0" x2={width} y1={baseline} y2={baseline} className="chart-gridline" />
        {history.map((row, i) => {
          const center = gap * (i + 0.5);
          const income = row.incomeOre / scale * height;
          const expense = row.expenseOre / scale * height;
          return <g key={row.month}>
            <title>{monthLabel(row.month)}: in {formatSek(row.incomeOre)}, out {formatSek(row.expenseOre)}</title>
            <rect className="chart-income" x={center - 23} y={baseline - income} width="20" height={income} rx="2" />
            <rect className="chart-expense" x={center + 3} y={Math.min(baseline,baseline-expense)} width="20" height={Math.abs(expense)} rx="2" />
            <text className="chart-label" x={center} y={height + 22} textAnchor="middle">{monthLabel(row.month)}</text>
          </g>;
        })}
      </svg>
      <details className="chart-details">
        <summary>View exact monthly amounts</summary>
        <table><thead><tr><th scope="col">Month</th><th scope="col">Income</th><th scope="col">Net spending</th></tr></thead>
          <tbody>{history.map((row) => <tr key={row.month}>
            <th scope="row">{monthLabel(row.month)}</th><td>{formatSek(row.incomeOre)}</td><td>{formatSek(row.expenseOre)}{row.unresolvedCount?" (provisional)":""}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}
