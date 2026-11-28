import { useState } from "react";
import { Text } from "react-native";
import { buildOverview, formatSek } from "@money-monkeys/core";
import { Button, Card, ErrorText, Loading, Page, styles } from "../../components/ui";
import { useAuth } from "../../features/auth/auth";
import { useFinance } from "../../features/finance/finance";
import PaymentList from "../../features/finance/PaymentList";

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
      <Card><Text style={styles.muted}>Money in</Text><Text style={styles.amount}>{formatSek(overview.summary.incomeOre)}</Text>
        <Text style={styles.muted}>Money out</Text><Text style={styles.amount}>{formatSek(overview.summary.expenseOre)}</Text>
        <Text style={styles.muted}>Net cash flow</Text><Text style={styles.amount}>{formatSek(overview.summary.netOre)}</Text>
        <Text style={styles.muted}>Still to pay this month (excluding older overdue bills)</Text>
        <Text style={styles.amount}>{formatSek(overview.stillToPayOre)}</Text></Card>
      <PaymentList title="Overdue" rows={overview.overdue} empty="No overdue bills." />
      <PaymentList title="Due in the next 7 days" rows={overview.dueSoon} empty="No bills due soon." />
    </>}
    <Button title="Refresh" secondary disabled={busy || signingOut} onPress={() => void refresh()} />
    <Text style={styles.muted}>{session?.user.email}</Text>
    <Button title={signingOut ? "Signing out…" : "Sign out"} secondary disabled={busy || signingOut} onPress={() => void signOut()} />
  </Page>;
}
