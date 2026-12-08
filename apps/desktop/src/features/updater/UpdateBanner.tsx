import type { AppUpdater } from "./use-app-updater";
import { updateInProgress } from "./updater-controller";
import "./updater.css";

const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + " MB";

export default function UpdateBanner({ updater, blocked }: { updater: AppUpdater; blocked: boolean }) {
  const { state, controller } = updater;
  if (!state.enabled || !state.visible) return null;
  const progress = updateInProgress(state);
  const title = state.phase === "checking" ? "Checking for updates…"
    : state.phase === "up-to-date" ? "You're up to date (v" + state.currentVersion + ")"
    : state.phase === "error" ? state.message
    : state.phase === "downloading" ? "Downloading Money Monkeys " + state.version + "…"
    : state.phase === "installing" ? "Verifying and installing update…"
    : state.phase === "restarting" ? "Restarting Money Monkeys…"
    : "Money Monkeys " + state.version + " is available";
  const total = state.totalBytes;
  return (
    <aside className="update-banner" aria-label="Application updates">
      <div className="update-copy" role={state.phase === "error" ? "alert" : "status"}>
        <strong>{title}</strong>
        {state.phase === "available" && <span>Save any unfinished edits before restarting.</span>}
        {state.phase === "downloading" && <>
          <span>{mb(state.downloadedBytes)}{total !== null ? " / " + mb(total) : " downloaded"}</span>
          <progress aria-label="Update download progress" {...(total !== null && total > 0
            ? { max: total, value: Math.min(state.downloadedBytes, total) } : {})} />
        </>}
      </div>
      <div className="update-actions">
        {state.phase === "available" && <button className="update-primary" disabled={blocked}
          onClick={() => void controller.install()}>Update &amp; restart</button>}
        {state.phase === "error" && state.retry && <button className="update-primary" disabled={blocked}
          onClick={() => void controller.retry()}>Retry</button>}
        {!progress && state.phase !== "checking" && state.retry !== "restart" &&
          <button className="update-later" onClick={controller.later}>{state.phase === "up-to-date" ? "Close" : "Later"}</button>}
      </div>
    </aside>
  );
}
