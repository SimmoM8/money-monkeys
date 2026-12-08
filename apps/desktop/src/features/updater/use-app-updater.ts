import { useEffect, useMemo, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import manifest from "../../../package.json";
import { createUpdaterController, updaterEnabled, UPDATE_INTERVAL_MS } from "./updater-controller";

export function useAppUpdater() {
  const controller = useMemo(() => createUpdaterController(
    updaterEnabled(isTauri(), import.meta.env.DEV),
    manifest.version,
    { check: () => check({ timeout: 30_000 }), relaunch },
  ), []);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    if (!state.enabled) return;
    controller.start();
    // Deferral also prevents duplicate launch requests during React StrictMode's
    // development setup/cleanup cycle.
    const launch = window.setTimeout(() => void controller.checkForUpdates(), 0);
    const interval = window.setInterval(() => void controller.checkForUpdates(), UPDATE_INTERVAL_MS);
    return () => {
      window.clearTimeout(launch);
      window.clearInterval(interval);
      controller.stop();
    };
  }, [controller, state.enabled]);

  return { state, controller };
}

export type AppUpdater = ReturnType<typeof useAppUpdater>;
