import { constants } from "node:fs";
import { mkdir, lstat, open, rename, rm, rmdir, readdir, unlink, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type Config = { url: string; publishableKey: string; author?:string };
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
  {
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
  if(fallback.author!==undefined&&typeof fallback.author!=="string")throw new Error("Invalid author label.");
  return { url: parsed.origin, publishableKey: key,...(typeof fallback.author==="string"?{author:fallback.author}:{}) };
}

export async function readSession(directory: string): Promise<StoredSession | null> {
  await assertLease(directory);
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
  await assertLease(directory);
  const temp = join(directory, ".session-" + randomUUID());
  try {
    const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await file.chmod(0o600);
      await file.writeFile(JSON.stringify(session) + "\n", "utf8");
      await file.sync();
    } finally { await file.close(); }
    await assertLease(directory);
    await rename(temp, join(directory, "session.json"));
  } finally { await rm(temp, { force: true }); }
}

export async function removeSession(directory: string): Promise<void> {
  await assertLease(directory);
  await rm(join(directory, "session.json"), { force: true });
}

const LOCK_MAX_AGE_MS = 120_000;
const HEARTBEAT_MS = 15_000;
const LOCKED = "CLI session is locked. Finish the other command before retrying.";
const lease = new AsyncLocalStorage<{ directory: string; owner: string }>();

async function assertLease(directory: string) {
  const current = lease.getStore();
  if (current?.directory === directory) {
    try { await lstat(current.owner); }
    catch { throw new Error("CLI session lock expired. Retry after the other command finishes."); }
  }
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    // EPERM means it exists but cannot be signalled. Unknown errors fail closed.
    return !(typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH");
  }
}

async function clearStaleLock(lock: string): Promise<void> {
  const stat = await lstat(lock).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (!stat) return;
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid())) throw new Error(LOCKED);
  const names = await readdir(lock);
  if (!names.length) {
    // Legacy empty lock directories: recover only once stale.
    if (Date.now() - stat.mtimeMs <= LOCK_MAX_AGE_MS) throw new Error(LOCKED);
    await rmdir(lock).catch((error: unknown) => { if (!missing(error)) throw new Error(LOCKED); });
    return;
  }
  if (names.length !== 1 || !/^owner-[0-9a-f-]{36}\.json$/.test(names[0]!)) throw new Error(LOCKED);
  const owner = join(lock, names[0]!);
  const details = await lstat(owner).catch((error: unknown) => {
    if (missing(error)) throw new Error(LOCKED);
    throw error;
  });
  let metadata: Record<string, unknown> | null = null;
  try { metadata = object(await readPrivateJson(owner)); } catch { /* malformed metadata ages out */ }
  const pid = metadata?.pid;
  const validPid = typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid <= 2147483647;
  const latest = await lstat(owner).catch(() => { throw new Error(LOCKED); });
  if (latest.ino !== details.ino || latest.dev !== details.dev) throw new Error(LOCKED);
  const stale = Date.now() - latest.mtimeMs > LOCK_MAX_AGE_MS;
  if (!stale && (!validPid || pidAlive(pid))) throw new Error(LOCKED);
  // Only the process that removes this unique owner file may remove the directory.
  // A successor's directory is published nonempty, so rmdir cannot remove it.
  try { await unlink(owner); }
  catch { throw new Error(LOCKED); }
  await rmdir(lock).catch((error: unknown) => { if (!missing(error)) throw new Error(LOCKED); });
}

/** Refresh tokens rotate. Publish a nonempty lock atomically; renew its lease while active. */
export async function withSessionLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  await ensureDirectory(directory);
  const lock = join(directory, "session.lock");
  await clearStaleLock(lock);
  const id = randomUUID();
  const staging = join(directory, ".lock-" + id);
  const name = "owner-" + id + ".json";
  const owner = join(lock, name);
  await mkdir(staging, { mode: 0o700 });
  try {
    await writeFile(join(staging, name), JSON.stringify({ pid: process.pid, timestamp: Date.now() }) + "\n",
      { mode: 0o600, flag: "wx" });
    try { await rename(staging, lock); }
    catch { throw new Error(LOCKED); }
  } finally { await rm(staging, { recursive: true, force: true }); }

  const heartbeat = setInterval(() => {
    const now = new Date();
    void utimes(owner, now, now).catch(() => undefined);
  }, HEARTBEAT_MS);
  heartbeat.unref();
  try {
    return await lease.run({ directory, owner }, async () => {
      const result = await operation();
      await assertLease(directory);
      return result;
    });
  }
  finally {
    clearInterval(heartbeat);
    // If our lease was recovered, never delete a successor's lock.
    let removed = false;
    try { await unlink(owner); removed = true; }
    catch (error) { if (!missing(error)) throw error; }
    if (removed) await rmdir(lock).catch((error: unknown) => {
      // A new process may already have published a nonempty successor directory.
      if (!missing(error) && !(typeof error === "object" && error !== null && "code" in error &&
        (error.code === "ENOTEMPTY" || error.code === "EEXIST"))) throw error;
    });
  }
}
