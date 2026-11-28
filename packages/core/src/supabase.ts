import { createClient, type SupabaseClientOptions } from "@supabase/supabase-js";
import type { Database } from "./database";

export type SupabaseOptions = SupabaseClientOptions<"public">;

export function createSupabaseClient(
  url: string,
  publishableKey: string,
  options?: SupabaseOptions,
) {
  return createClient<Database>(url, publishableKey, options);
}

export type MoneyMonkeysClient = ReturnType<typeof createSupabaseClient>;
export type { Session, User } from "@supabase/supabase-js";

export { processLock } from "@supabase/supabase-js";
