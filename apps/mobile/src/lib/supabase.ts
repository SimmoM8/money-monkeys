import "react-native-url-polyfill/auto";
import * as SecureStore from "expo-secure-store";
import { createSupabaseClient, processLock } from "@money-monkeys/core";

// Supabase sessions may exceed the size of one Keychain item. Store small
// chunks under a generation-specific prefix, then atomically switch the manifest.
const CHUNK_SIZE = 450;
const STORE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
type Manifest = { generation: string; count: number };

async function manifest(key: string): Promise<Manifest | null> {
  const raw = await SecureStore.getItemAsync(key, STORE_OPTIONS);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Manifest;
  if (!/^[a-z0-9-]+$/.test(parsed.generation) || !Number.isInteger(parsed.count) ||
      parsed.count < 1 || parsed.count > 256) throw new Error("Invalid secure session metadata.");
  return parsed;
}

const chunkKey = (key: string, generation: string, index: number) => key + "." + generation + "." + index;
async function clearChunks(key: string, old: Manifest | null) {
  if (!old) return;
  await Promise.all(Array.from({ length: old.count }, (_, index) =>
    SecureStore.deleteItemAsync(chunkKey(key, old.generation, index), STORE_OPTIONS)));
}

const storage = {
  async getItem(key: string): Promise<string | null> {
    const current = await manifest(key);
    if (!current) return null;
    const chunks = await Promise.all(Array.from({ length: current.count }, (_, index) =>
      SecureStore.getItemAsync(chunkKey(key, current.generation, index), STORE_OPTIONS)));
    if (chunks.some((value) => value === null)) throw new Error("Incomplete secure session.");
    return chunks.join("");
  },
  async setItem(key: string, value: string): Promise<void> {
    const old = await manifest(key).catch(() => null);
    const generation = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    // Encode UTF-16 as ASCII to avoid splitting a surrogate pair across native calls.
    const encoded = encodeURIComponent(value);
    const count = Math.ceil(encoded.length / CHUNK_SIZE) || 1;
    if (count > 256) throw new Error("Secure session exceeds storage limit.");
    const next = { generation, count };
    try {
      for (let index = 0; index < count; index++) {
        await SecureStore.setItemAsync(chunkKey(key, generation, index),
          encoded.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE), STORE_OPTIONS);
      }
      await SecureStore.setItemAsync(key, JSON.stringify(next), STORE_OPTIONS);
    } catch (error) {
      await clearChunks(key, next).catch(() => undefined);
      throw error;
    }
    await clearChunks(key, old).catch(() => undefined);
  },
  async removeItem(key: string): Promise<void> {
    const old = await manifest(key).catch(() => null);
    await SecureStore.deleteItemAsync(key, STORE_OPTIONS);
    await clearChunks(key, old);
  },
};

const sessionStorage = {
  ...storage,
  async getItem(key: string) {
    const value = await storage.getItem(key);
    return value === null ? null : decodeURIComponent(value);
  },
};

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

function validUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && /^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) &&
      parsed.hostname !== "your-project.supabase.co" && !parsed.username && !parsed.password &&
      !parsed.port && parsed.pathname === "/" && !parsed.search && !parsed.hash;
  } catch { return false; }
}

export const supabase = validUrl(url) && key && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key) && key !== "sb_publishable_your-placeholder"
  ? createSupabaseClient(url, key, {
      auth: { storage: sessionStorage, lock: processLock, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })
  : null;
