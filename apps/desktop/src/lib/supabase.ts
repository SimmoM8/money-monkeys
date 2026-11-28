import { createSupabaseClient } from "@money-monkeys/core";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

export const NATIVE_AUTH_REDIRECT = "com.simmom8.moneymonkeys://auth/callback";
export const WEB_AUTH_REDIRECT = "http://127.0.0.1:1420/";

function validProjectUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".supabase.co") &&
      !parsed.username && !parsed.password && !parsed.port &&
      parsed.pathname === "/" && !parsed.search && !parsed.hash &&
      parsed.hostname !== "your-project.supabase.co";
  } catch {
    return false;
  }
}

export const supabase = validProjectUrl(url) && publishableKey?.startsWith("sb_publishable_")
  ? createSupabaseClient(url, publishableKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;
