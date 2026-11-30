import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Text } from "react-native";
import { AuthProvider, useAuth } from "../features/auth/auth";
import { Loading, Page, useUI } from "../components/ui";
import { supabase } from "../lib/supabase";

function Routes() {
  const { session, loading } = useAuth();
  if (loading) return <Page><Loading /></Page>;
  return <Stack screenOptions={{ headerShown: false }}>
    <Stack.Protected guard={!session}><Stack.Screen name="sign-in" /></Stack.Protected>
    <Stack.Protected guard={!!session}><Stack.Screen name="(tabs)" /></Stack.Protected>
  </Stack>;
}

export default function RootLayout() {
  const {styles}=useUI();
  if (!supabase) return <Page><Text style={styles.title}>Money Monkeys</Text>
    <Text style={styles.error}>Configure EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in apps/mobile/.env, then restart Expo.</Text>
  </Page>;
  return <AuthProvider client={supabase}><StatusBar style="auto" /><Routes /></AuthProvider>;
}
