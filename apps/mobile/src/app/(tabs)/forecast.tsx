import { Text } from "react-native";
import { buildForecast, formatSek, type ForecastMonth } from "@money-monkeys/core";
import { Button, Card, ErrorText, Loading, Page, useUI } from "../../components/ui";
import { useFinance } from "../../features/finance/finance";

export default function Forecast() {
 const {styles}=useUI();
  const { snapshot, today, busy, error, refresh } = useFinance();
  let rows: ForecastMonth[] = [];
  let calculationError = "";
  try { if (snapshot) rows = buildForecast(snapshot, today); }
  catch (reason) { calculationError = reason instanceof Error ? reason.message : "Could not calculate forecast."; }
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.title}>12-month forecast</Text>
    <ErrorText message={error || calculationError} />
    {!snapshot && busy && <Loading />}
    {snapshot && !snapshot.income.some((row) => row.active) && <Text style={styles.muted}>Add active income sources under Manage.</Text>}
    <Text style={styles.muted}>Full calendar months, not actual cash flow. Avoid duplicate obligations across bills, subscriptions and debts.</Text>
    {[...new Set(rows.flatMap(row=>row.warnings.map(w=>w.message)))].map(message=><Text key={message} style={styles.muted}>{message}</Text>)}
    {rows.map((row) => <Card key={row.month}>
      <Text style={styles.heading}>{row.month}</Text>
      <Text style={styles.text}>Certain income: {formatSek(row.incomeOre)}{row.incomeUpsideOre>0?" · up to "+formatSek(row.incomeOre+row.incomeUpsideOre):""}</Text>
      <Text style={styles.text}>Uncertain income (excluded): {formatSek(row.uncertainIncomeOre)}</Text>
      <Text style={styles.text}>Recorded obligations: {formatSek(row.obligationsOre)}</Text>
      <Text style={styles.text}>Known outflows: {formatSek(row.expenseOre)}</Text>
      <Text style={styles.text}>Savings before assumptions: {formatSek(row.savingsOre)}</Text>
      {row.assumptions.map(a=><Text key={a.assumption_id} style={styles.muted}>{a.expected_date} · {a.name} · {a.direction} · {a.confidence} · {formatSek(a.min_amount_ore)} – {formatSek(a.max_amount_ore)}</Text>)}
      {row.assumptionScenarios.map(a=><Text key={a.confidence} style={styles.text}>{a.confidence} scenario: {formatSek(a.minProjectedOre!)} – {formatSek(a.maxProjectedOre!)}</Text>)}
      <Text style={styles.muted}>Cumulative savings</Text><Text style={styles.amount}>{formatSek(row.cumulativeSavingsOre)}</Text>
    </Card>)}
    <Text style={styles.muted}>Includes recorded remaining obligations, with overdue obligations in the first month. Unknown invoice amounts and uncertain income are excluded from known totals. One-off bills and other overdue bills are covered by due/runway. Starts with zero cumulative savings.</Text>
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}
