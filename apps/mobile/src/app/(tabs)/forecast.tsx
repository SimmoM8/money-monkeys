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
    {rows.map((row) => <Card key={row.month}>
      <Text style={styles.heading}>{row.month}</Text>
      <Text style={styles.text}>Expected income: {formatSek(row.incomeOre)}</Text>
      <Text style={styles.text}>Expected expenses: {formatSek(row.expenseOre)}</Text>
      <Text style={styles.text}>Savings: {formatSek(row.savingsOre)}</Text>
      <Text style={styles.muted}>Cumulative savings</Text><Text style={styles.amount}>{formatSek(row.cumulativeSavingsOre)}</Text>
    </Card>)}
    <Text style={styles.muted}>Excludes one-off bills, prior overdue amounts and actual transactions. No interest/fees; starts with zero cumulative savings.</Text>
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}
