import { useState } from "react";
import { Text } from "react-native";
import { useAuth } from "../features/auth/auth";
import { Button, Card, ErrorText, Field, Page, useUI } from "../components/ui";

export default function SignIn() {
 const {styles}=useUI();
  const { client, error: restoreError } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (busy) return;
    if (!email.trim() || !password) { setError("Enter email and password."); return; }
    setBusy(true); setError("");
    try {
      const result = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) setError("Sign-in failed. Check your credentials.");
    } catch { setError("Could not sign in. Check your connection."); }
    finally { setPassword(""); setBusy(false); }
  }
  return <Page><Text style={styles.muted}>PERSONAL FINANCE · SEK</Text><Text style={styles.title}>Money Monkeys</Text>
    <Card><Text style={styles.heading}>Sign in</Text>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" autoComplete="email" editable={!busy} />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none"
        autoComplete="current-password" editable={!busy} />
      <ErrorText message={error || restoreError} />
      <Button title={busy ? "Signing in…" : "Sign in"} disabled={busy} onPress={() => void submit()} />
    </Card>
  </Page>;
}
