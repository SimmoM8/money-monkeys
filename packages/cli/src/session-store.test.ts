import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig, readSession, saveSession, removeSession, withSessionLock } from "./session-store";

let directory: string;
const config = { url: "https://example-test.supabase.co", publishableKey: "sb_publishable_placeholder" };
const session = { url: config.url, userId: "synthetic-owner", refreshToken: "synthetic-refresh-token" };
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "money-monkeys-cli-test-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

describe("private CLI session files", () => {
  it("atomically replaces a mode 600 refresh-only session", async () => {
    await withSessionLock(directory, async () => {
      expect(await readSession(directory)).toBeNull();
      await saveSession(directory, session);
      expect((await stat(join(directory, "session.json"))).mode & 0o777).toBe(0o600);
      expect(await readSession(directory)).toEqual(session);
      await saveSession(directory, { ...session, refreshToken: "rotated-synthetic-token" });
      expect(JSON.parse(await readFile(join(directory, "session.json"), "utf8"))).toEqual({ ...session, refreshToken: "rotated-synthetic-token" });
      await removeSession(directory);
      expect(await readSession(directory)).toBeNull();
    });
  });
  it("rejects parallel runs and releases the lock on errors", async () => {
    await expect(withSessionLock(directory, async () => {
      await expect(withSessionLock(directory, async () => undefined)).rejects.toThrow("locked");
      throw new Error("synthetic failure");
    })).rejects.toThrow("synthetic failure");
    await expect(withSessionLock(directory, async () => "ok")).resolves.toBe("ok");
  });
  it("writes PID and timestamp and refreshes lock ownership", async () => {
    await withSessionLock(directory, async () => {
      const lock = join(directory, "session.lock");
      const [name] = await readdir(lock);
      expect(name).toMatch(/^owner-/);
      const data = JSON.parse(await readFile(join(lock, name!), "utf8"));
      expect(data.pid).toBe(process.pid);
      expect(data.timestamp).toBeGreaterThan(Date.now() - 10_000);
    });
  });
  async function fakeLock(pid: number, ageMs: number) {
    const lock = join(directory, "session.lock");
    await mkdir(lock, { mode: 0o700 });
    const path = join(lock, "owner-00000000-0000-4000-8000-000000000001.json");
    await writeFile(path, JSON.stringify({ pid, timestamp: Date.now() - ageMs }), { mode: 0o600 });
    const time = new Date(Date.now() - ageMs);
    await utimes(path, time, time);
  }
  it("recovers a dead PID even when the lock is recent", async () => {
    await fakeLock(2147483647, 1000);
    await expect(withSessionLock(directory, async () => "recovered")).resolves.toBe("recovered");
  });
  it("recovers an expired heartbeat even if the PID exists", async () => {
    await fakeLock(process.pid, 121_000);
    await expect(withSessionLock(directory, async () => "recovered")).resolves.toBe("recovered");
  });
  it("recovers an old empty legacy lock", async () => {
    const lock = join(directory, "session.lock");
    await mkdir(lock, { mode: 0o700 });
    const past = new Date(Date.now() - 121_000);
    await utimes(lock, past, past);
    await expect(withSessionLock(directory, async () => "recovered")).resolves.toBe("recovered");
  });
  it("does not allow a concurrent fresh lock to be removed", async () => {
    await withSessionLock(directory, async () => {
      await expect(withSessionLock(directory, async () => undefined)).rejects.toThrow("locked");
      expect((await readdir(join(directory, "session.lock"))).length).toBe(1);
    });
  });
  it("prevents a recovered owner from persisting a rotated session", async () => {
    await expect(withSessionLock(directory, async () => {
      const lock = join(directory, "session.lock");
      const [name] = await readdir(lock);
      const old = new Date(Date.now() - 121_000);
      await utimes(join(lock, name!), old, old);
      await withSessionLock(directory, async () => { await saveSession(directory, session); });
      await saveSession(directory, { ...session, refreshToken: "obsolete" });
    })).rejects.toThrow("lock expired");
    expect(await readSession(directory)).toEqual(session);
  });
  it("rejects permissive session files and symlinks", async () => {
    const path = join(directory, "session.json");
    await writeFile(path, JSON.stringify(session), { mode: 0o600 });
    await chmod(path, 0o644);
    await expect(readSession(directory)).rejects.toThrow("mode 600");
    await rm(path);
    await writeFile(join(directory, "other.json"), JSON.stringify(session), { mode: 0o600 });
    await symlink(join(directory, "other.json"), path);
    await expect(readSession(directory)).rejects.toThrow("Could not open private CLI file");
  });
  it("rejects unsafe directory modes", async () => {
    const path = join(directory, "unsafe");
    await mkdir(path, { mode: 0o755 });
    await chmod(path, 0o755);
    await expect(withSessionLock(path, async () => undefined)).rejects.toThrow("mode 700");
  });
  it("reads private config with env overrides, rejects secret keys and untrusted hosts", async () => {
    await writeFile(join(directory, "config.json"), JSON.stringify(config), { mode: 0o600 });
    await expect(readConfig(directory, {})).resolves.toEqual(config);
    await expect(readConfig(directory, { MONEY_MONKEYS_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_other" })).resolves.toEqual({ ...config, publishableKey: "sb_publishable_other" });
    await expect(readConfig(directory, { MONEY_MONKEYS_SUPABASE_PUBLISHABLE_KEY: "sb_secret_placeholder" })).rejects.toThrow("Secret keys");
    await expect(readConfig(directory, { MONEY_MONKEYS_SUPABASE_URL: "https://example-test.supabase.co.evil.example" })).rejects.toThrow("HTTPS hosted");
  });
});
