import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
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
