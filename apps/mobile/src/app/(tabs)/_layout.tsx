import { Tabs } from "expo-router";
import { useAuth } from "../../features/auth/auth";
import { FinanceProvider } from "../../features/finance/finance";
import { colors } from "../../components/ui";

export default function TabLayout() {
  const { client, session } = useAuth();
  if (!session) return null;
  return <FinanceProvider key={session.user.id} client={client} userId={session.user.id}>
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.green, tabBarInactiveTintColor: colors.muted }}>
      <Tabs.Screen name="index" options={{ title: "Overview" }} />
      <Tabs.Screen name="bills" options={{ title: "Bills" }} />
      <Tabs.Screen name="cash-flow" options={{ title: "Cash flow" }} />
      <Tabs.Screen name="forecast" options={{ title: "Forecast" }} />
      <Tabs.Screen name="bank" options={{ title: "Bank" }} />
      <Tabs.Screen name="review" options={{ title: "Review" }} />
      <Tabs.Screen name="planning" options={{ title: "Planning" }} />
      <Tabs.Screen name="manage" options={{ title: "Manage" }} />
    </Tabs>
  </FinanceProvider>;
}
