import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ReactNode } from "react";

export const colors = { background: "#f5f4ef", panel: "#ffffff", text: "#242620", muted: "#65695f",
  green: "#334631", positive: "#34683a", danger: "#a72c2c", line: "#dfded7" };
export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  page: { padding: 18, gap: 14, paddingBottom: 36 },
  title: { fontSize: 28, fontWeight: "700", color: colors.text },
  heading: { fontSize: 18, fontWeight: "600", color: colors.text },
  text: { fontSize: 15, color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  error: { fontSize: 14, color: colors.danger },
  card: { backgroundColor: colors.panel, borderColor: colors.line, borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  input: { padding: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.panel, color: colors.text, fontSize: 16 },
  label: { fontSize: 13, fontWeight: "600", color: colors.text },
  button: { minHeight: 44, padding: 12, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: colors.green },
  secondary: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line },
  buttonText: { color: "#fff", fontSize: 15, fontWeight: "600" },
  secondaryText: { color: colors.text },
  disabled: { opacity: 0.5 },
  amount: { fontSize: 22, fontWeight: "700", color: colors.text },
});

export function Page({ children, refresh, refreshing = false }: { children: ReactNode; refresh?: () => void; refreshing?: boolean }) {
  return <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled"
      {...(refresh ? { refreshControl: <RefreshControl refreshing={refreshing} onRefresh={refresh} /> } : {})}>
      {children}
    </ScrollView>
  </SafeAreaView>;
}

export function Button({ title, onPress, disabled = false, secondary = false }: {
  title: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{title}</Text>
  </Pressable>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={{ gap: 5 }}><Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={styles.input} {...props} />
  </View>;
}

export function Card({ children }: { children: ReactNode }) { return <View style={styles.card}>{children}</View>; }
export function ErrorText({ message }: { message: string }) {
  return message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null;
}
export function Loading() { return <ActivityIndicator color={colors.green} accessibilityLabel="Loading" />; }
