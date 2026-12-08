import type { DownloadEvent } from "@tauri-apps/plugin-updater";

export const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

type Phase = "idle" | "checking" | "available" | "up-to-date" | "downloading" | "installing" | "restarting" | "error";
type Retry = "check" | "install" | "restart";
export type UpdateState = {
  enabled: boolean;
  currentVersion: string;
  phase: Phase;
  version: string | null;
  visible: boolean;
  downloadedBytes: number;
  totalBytes: number | null;
  message: string;
  retry: Retry | null;
};

export interface UpdateResource {
  version: string;
  downloadAndInstall(onEvent: (event: DownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

export interface UpdateBackend {
  check(): Promise<UpdateResource | null>;
  relaunch(): Promise<void>;
}

export function updaterEnabled(native: boolean, development: boolean): boolean {
  return native && !development;
}

export function updateInProgress(state: UpdateState): boolean {
  return state.phase === "downloading" || state.phase === "installing" || state.phase === "restarting";
}

/** The native updater owns semantic-version comparison and signature verification. */
export function createUpdaterController(enabled: boolean, currentVersion: string, backend: UpdateBackend) {
  let state: UpdateState = {
    enabled, currentVersion, phase: "idle", version: null, visible: false,
    downloadedBytes: 0, totalBytes: null, message: "", retry: null,
  };
  let update: UpdateResource | null = null;
  let active = false;
  let generation = 0;
  let busy = false;
  let dismissed = false;
  let installed = false;
  const listeners = new Set<() => void>();

  function publish(patch: Partial<UpdateState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  async function release(resource: UpdateResource | null) {
    // Cleanup must never mask the actual update result.
    if (resource) await resource.close().catch(() => undefined);
  }

  async function checkForUpdates(manual = false) {
    if (!enabled || !active || busy || installed) return;
    if (manual) dismissed = false;
    busy = true;
    const run = generation;
    const previous = update;
    publish({ phase: "checking", visible: manual || (!dismissed && !!previous), message: "", retry: null });
    try {
      const next = await backend.check();
      if (!active || run !== generation) {
        await release(next);
        return;
      }
      update = next;
      await release(previous);
      if (!active || run !== generation) return;
      publish({
        phase: next ? "available" : manual ? "up-to-date" : "idle",
        version: next?.version ?? null,
        visible: next ? !dismissed : manual,
        downloadedBytes: 0, totalBytes: null, message: "", retry: null,
      });
    } catch {
      if (active && run === generation) {
        publish({
          phase: "error", visible: manual || (!dismissed && !!previous),
          version: previous?.version ?? null,
          message: "Could not check for updates. Check your connection and try again.",
          retry: "check",
        });
      }
    } finally { busy = false; }
  }

  async function restartInstalled() {
    publish({ phase: "restarting", visible: true, retry: null, message: "" });
    try {
      await backend.relaunch();
    } catch {
      publish({
        phase: "error", visible: true, retry: "restart",
        message: "The update is installed, but Money Monkeys could not restart. Try restarting again.",
      });
    }
  }

  async function install() {
    if (!enabled || !active || busy || installed || !update) return;
    busy = true;
    dismissed = false;
    const resource = update;
    const run = generation;
    publish({
      phase: "downloading", visible: true, message: "", retry: null,
      downloadedBytes: 0, totalBytes: null,
    });
    try {
      await resource.downloadAndInstall(event => {
        if (!active || run !== generation) return;
        switch (event.event) {
          case "Started":
            publish({ phase: "downloading", downloadedBytes: 0, totalBytes: event.data.contentLength ?? null });
            break;
          case "Progress":
            publish({ downloadedBytes: state.downloadedBytes + event.data.chunkLength });
            break;
          case "Finished":
            publish({ phase: "installing" });
            break;
        }
      });
      // Only a successful native installation permits relaunch.
      installed = true;
      update = null;
      await release(resource);
      if (active && run === generation) await restartInstalled();
    } catch {
      if (active && run === generation) {
        publish({
          phase: "error", visible: true, retry: "install",
          message: "Could not download, verify or install the update. Try again.",
        });
      } else {
        update = null;
        await release(resource);
      }
    } finally { busy = false; }
  }

  async function retry() {
    if (busy || !enabled || !active) return;
    if (state.retry === "install") {
      // Obtain fresh metadata before retrying instead of trusting an old resource.
      await checkForUpdates(true);
      if (state.phase === "available") await install();
    } else if (state.retry === "restart" && installed) {
      busy = true;
      try { await restartInstalled(); } finally { busy = false; }
    } else await checkForUpdates(true);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    start() { active = enabled; },
    stop() {
      active = false;
      generation++;
      // A download/install operation owns its resource until it completes.
      if (!updateInProgress(state)) {
        const previous = update;
        update = null;
        void release(previous);
      }
    },
    checkForUpdates,
    install,
    retry,
    later() {
      if (busy || installed) return;
      dismissed = true;
      publish({ visible: false });
    },
  };
}

export type UpdaterController = ReturnType<typeof createUpdaterController>;
