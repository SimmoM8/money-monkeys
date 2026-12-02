import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createSupabaseClient, type MoneyMonkeysClient, type Session, type User } from "@money-monkeys/core";
import { readSession, saveSession, removeSession, type Config } from "./session-store";

function prompt(label: string, hidden: boolean): Promise<string> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error("Interactive login requires a terminal. Use --refresh-token for noninteractive login.");
  return new Promise((resolve, reject) => {
    const sink = hidden ? new Writable({ write(_chunk, _encoding, callback) { callback(); } }) : process.stderr;
    const rl = createInterface({ input: process.stdin, output: sink, terminal: true, historySize: 0 });
    let completed = false;
    const finish = (value: string | null) => {
      if (completed) return;
      completed = true;
      rl.close();
      if (hidden) process.stderr.write("\n");
      if (value === null) reject(new Error("Login cancelled."));
      else resolve(value);
    };
    rl.once("SIGINT", () => finish(null));
    rl.once("close", () => finish(null));
    rl.once("line", (value) => finish(value));
    process.stderr.write(label);
  });
}

async function readRefreshToken(): Promise<string> {
  let token = process.env.MONEY_MONKEYS_REFRESH_TOKEN;
  delete process.env.MONEY_MONKEYS_REFRESH_TOKEN;
  if (token === undefined) {
    if (process.stdin.isTTY) throw new Error("Provide the refresh token via a secure stdin pipe or environment, not argv.");
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      length += buffer.length;
      if (length > 8192) throw new Error("Invalid refresh token input.");
      chunks.push(buffer);
    }
    token = Buffer.concat(chunks).toString("utf8");
  }
  token = token.trim();
  if (!token || token.length > 8192 || /\s/.test(token)) throw new Error("Invalid refresh token input.");
  return token;
}

export function authClient(config: Config,author="accountant") {
  return createSupabaseClient(config.url, config.publishableKey, {
    global:{headers:{"x-money-monkeys-author":author}},
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function persist(directory: string, config: Config, session: Session, expectedUserId?: string) {
  if (expectedUserId !== undefined && session.user.id !== expectedUserId) {
    throw new Error("Session owner changed. Sign in again.");
  }
  await saveSession(directory, { url: config.url, userId: session.user.id, refreshToken: session.refresh_token });
}

async function verifiedUser(client: MoneyMonkeysClient, expected: string): Promise<User> {
  const { data, error } = await client.auth.getUser();
  if (error || !data.user || data.user.id !== expected) throw new Error("Could not verify the authenticated user. Sign in again.");
  return data.user;
}

export async function login(client: MoneyMonkeysClient, config: Config, directory: string, useRefreshToken: boolean): Promise<User> {
  if (await readSession(directory)) throw new Error("Already signed in locally. Log out before starting another session.");
  let session: Session | null;
  if (useRefreshToken) {
    const { data, error } = await client.auth.refreshSession({ refresh_token: await readRefreshToken() });
    if (error || !data.session) throw new Error("Refresh-token login failed. Obtain a fresh token securely.");
    session = data.session;
  } else {
    const email = (await prompt("Email: ", false)).trim();
    if (!email || !email.includes("@") || email.length > 320) throw new Error("Enter a valid email address.");
    const password = await prompt("Password: ", true);
    if (!password) throw new Error("Password is required.");
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.session) throw new Error("Sign-in failed. Check your credentials.");
    session = data.session;
  }
  await persist(directory, config, session);
  return verifiedUser(client, session.user.id);
}

export async function restore(client: MoneyMonkeysClient, config: Config, directory: string): Promise<User> {
  const stored = await readSession(directory);
  if (!stored) throw new Error("Not signed in. Run money-monkeys login.");
  if (stored.url !== config.url) throw new Error("Saved session belongs to another Supabase project. Restore the original config before logout.");
  const { data, error } = await client.auth.refreshSession({ refresh_token: stored.refreshToken });
  if (error || !data.session) throw new Error("Could not refresh session. Check connectivity or sign in again.");
  await persist(directory, config, data.session, stored.userId);
  return verifiedUser(client, stored.userId);
}

export async function logout(client: MoneyMonkeysClient, config: Config, directory: string): Promise<void> {
  const stored = await readSession(directory);
  if (!stored) return;
  if (stored.url !== config.url) throw new Error("Saved session belongs to another project. Restore the original config before logout.");
  let revoked = false;
  try {
    await restore(client, config, directory);
    const { error } = await client.auth.signOut({ scope: "local" });
    revoked = !error;
  } catch {
    // Local logout still removes credentials; remote revocation is not guaranteed.
  } finally { await removeSession(directory); }
  if (!revoked) throw new Error("Local session removed, but server revocation could not be confirmed.");
}
