import { useState } from "react";
import { Text } from "react-native";
import { buildOverview, formatSek } from "@money-monkeys/core";
import { Button, Card, ErrorText, Loading, Page, styles } from "../../components/ui";
import { useAuth } from "../../features/auth/auth";
import { useFinance } from "../../features/finance/finance";
import PaydayCard from "../../features/finance/PaydayCard";

export default function Overview() {
  const { client, session } = useAuth();
  const { snapshot, today, busy, error, refresh } = useFinance();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  async function signOut() {
    if (signingOut || busy) return;
    setSigningOut(true); setSignOutError("");
    try {
      const result = await client.auth.signOut({ scope: "local" });
      if (result.error) setSignOutError("Could not sign out. Try again.");
    } catch { setSignOutError("Could not sign out. Try again."); }
    finally { setSigningOut(false); }
  }
  const overview = snapshot ? buildOverview(snapshot.bills, snapshot.transactions, today) : null;
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.title}>Money Monkeys</Text><Text style={styles.muted}>Overview · {today.slice(0, 7)} · SEK</Text>
    <ErrorText message={error || signOutError} />
    {!overview && busy && <Loading />}
    {overview && <>
      <Card><Text style={styles.muted}>Income</Text><Text style={styles.amount}>{formatSek(overview.summary.incomeOre)}</Text>
        <Text style={styles.muted}>Net spending</Text><Text style={styles.amount}>{formatSek(overview.summary.expenseOre)}</Text>
        <Text style={styles.muted}>Economic net</Text><Text style={styles.amount}>{formatSek(overview.summary.netOre)}</Text>
        <Text style={styles.muted}>Still to pay this month (excluding older overdue bills)</Text>
        <Text style={styles.amount}>{formatSek(overview.stillToPayOre)}</Text></Card>
      <Text style={styles.muted}>Economic totals exclude matched transfers, repayments and duplicates. Check Review for coverage and unresolved flows.</Text>
      {!!overview.summary.unresolvedCount&&<ErrorText message={"Provisional: "+overview.summary.unresolvedCount+" unresolved rows ("+formatSek(overview.summary.unresolvedExpenseOre??0)+" debits / "+formatSek(overview.summary.unresolvedIncomeOre??0)+" credits)."} />}
      {snapshot && <PaydayCard snapshot={snapshot} />}
    </>}
    <Button title="Refresh" secondary disabled={busy || signingOut} onPress={() => void refresh()} />
    <Text style={styles.muted}>{session?.user.email}</Text>
    <Button title={signingOut ? "Signing out…" : "Sign out"} secondary disabled={busy || signingOut} onPress={() => void signOut()} />
  </Page>;
}
