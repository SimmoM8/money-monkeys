import { constants } from "node:fs";
import { mkdir, lstat, open, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Config = { url: string; publishableKey: string };
export type StoredSession = { url: string; userId: string; refreshToken: string };

export const configDirectory = () => join(homedir(), ".config", "money-monkeys");

function missing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

async function ensureDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid())) {
    throw new Error("CLI config directory must be owned by you and have mode 700.");
  }
}

async function readPrivateJson(path: string): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch((error: unknown) => {
    if (missing(error)) return null;
    throw new Error("Could not open private CLI file.");
  });
  if (!file) return null;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 ||
        (process.getuid && stat.uid !== process.getuid()) || stat.size > 65536) {
      throw new Error("CLI files must be owned by you, regular files with mode 600.");
    }
    try { return JSON.parse(await file.readFile("utf8")) as unknown; }
    catch { throw new Error("Invalid private CLI file."); }
  } finally { await file.close(); }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid CLI configuration or session.");
  return value as Record<string, unknown>;
}

export async function readConfig(directory: string, env: NodeJS.ProcessEnv): Promise<Config> {
  let fallback: Record<string, unknown> = {};
  if (!env.MONEY_MONKEYS_SUPABASE_URL || !env.MONEY_MONKEYS_SUPABASE_PUBLISHABLE_KEY) {
    const value = await readPrivateJson(join(directory, "config.json"));
    if (value !== null) fallback = object(value);
  }
  const url = env.MONEY_MONKEYS_SUPABASE_URL ?? fallback.url;
  const key = env.MONEY_MONKEYS_SUPABASE_PUBLISHABLE_KEY ?? fallback.publishableKey;
  if (typeof url !== "string" || typeof key !== "string" ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error("Configure a Supabase URL and sb_publishable_ key using env or config.json. Secret keys are not accepted.");
  }
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Invalid Supabase project URL."); }
  if (parsed.protocol !== "https:" || !/^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) ||
      parsed.username || parsed.password || parsed.port || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Use an HTTPS hosted Supabase project URL without a path.");
  }
  return { url: parsed.origin, publishableKey: key };
}

export async function readSession(directory: string): Promise<StoredSession | null> {
  const value = await readPrivateJson(join(directory, "session.json"));
  if (value === null) return null;
  const row = object(value);
  if (typeof row.url !== "string" || typeof row.userId !== "string" ||
      typeof row.refreshToken !== "string" || !row.refreshToken || row.refreshToken.length > 8192) {
    throw new Error("Invalid stored session. Remove it locally and sign in again.");
  }
  return { url: row.url, userId: row.userId, refreshToken: row.refreshToken };
}

export async function saveSession(directory: string, session: StoredSession): Promise<void> {
  const temp = join(directory, ".session-" + randomUUID());
  try {
    const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await file.chmod(0o600);
      await file.writeFile(JSON.stringify(session) + "\n", "utf8");
      await file.sync();
    } finally { await file.close(); }
    await rename(temp, join(directory, "session.json"));
  } finally { await rm(temp, { force: true }); }
}

export async function removeSession(directory: string): Promise<void> {
  await rm(join(directory, "session.json"), { force: true });
}

/** Refresh tokens rotate. Never let two CLI processes use one session concurrently. */
export async function withSessionLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  await ensureDirectory(directory);
  const lock = join(directory, "session.lock");
  try { await mkdir(lock, { mode: 0o700 }); }
  catch { throw new Error("CLI session is locked. Finish the other command before retrying."); }
  try { return await operation(); }
  finally { await rm(lock, { recursive: false, force: true }).catch(async () => {
    // rm without recursive cannot remove directories on Node; rmdir is intentional.
    const { rmdir } = await import("node:fs/promises");
    await rmdir(lock);
  }); }
}
