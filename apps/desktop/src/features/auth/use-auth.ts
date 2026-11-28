import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import type { MoneyMonkeysClient, Session } from "@money-monkeys/core";
import { NATIVE_AUTH_REDIRECT, WEB_AUTH_REDIRECT } from "../../lib/supabase";

const handledCodes = new Set<string>();

function isAuthCallback(url: URL, native: boolean) {
  const expected = new URL(native ? NATIVE_AUTH_REDIRECT : WEB_AUTH_REDIRECT);
  return url.protocol === expected.protocol && url.host === expected.host &&
    url.pathname === expected.pathname && !url.username && !url.password;
}

export function useAuth(client: MoneyMonkeysClient) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [callbackError, setCallbackError] = useState("");

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const native = isTauri();
    let authEventReceived = false;

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      authEventReceived = true;
      setSession(nextSession);
      setLoading(false);
    });

    void client.auth.getSession().then(({ data, error }) => {
      if (!active || authEventReceived) return;
      setSession(error ? null : data.session);
      setLoading(false);
      if (error) setCallbackError("Could not restore the session. Please sign in again.");
    }).catch(() => {
      if (!active || authEventReceived) return;
      setLoading(false);
      setCallbackError("Could not restore the session. Please sign in again.");
    });

    async function handleUrl(rawUrl: string) {
      if (!active) return;
      let url: URL;
      try { url = new URL(rawUrl); } catch { return; }
      if (!isAuthCallback(url, native)) return;
      const code = url.searchParams.get("code");
      const failed = url.searchParams.has("error") ||
        new URLSearchParams(url.hash.slice(1)).has("error");
      if (!native && (code || failed)) {
        window.history.replaceState(null, "", url.pathname);
      }
      if (failed) {
        setCallbackError("The magic link failed or expired. Request a new link.");
        return;
      }
      if (!code || handledCodes.has(code)) return;
      handledCodes.add(code);
      setCallbackError("");
      try {
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error && active) setCallbackError("Could not complete the magic link. Request a new link in this app.");
      } catch {
        if (active) setCallbackError("Could not complete the magic link. Request a new link in this app.");
      }
    }

    async function listenForLinks() {
      if (!active) return;
      if (!native) {
        await handleUrl(window.location.href);
        return;
      }
      try {
        const dispose = await onOpenUrl((urls) => {
          for (const url of urls) void handleUrl(url);
        });
        if (!active) { dispose(); return; }
        unlisten = dispose;
        const urls = await getCurrent();
        if (active) for (const url of urls ?? []) await handleUrl(url);
      } catch {
        if (active) setCallbackError("Magic-link callbacks are unavailable. Use email and password.");
      }
    }

    void Promise.resolve().then(listenForLinks);

    return () => {
      active = false;
      subscription.unsubscribe();
      unlisten?.();
    };
  }, [client]);

  return { session, loading, callbackError };
}
