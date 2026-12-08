import { describe, expect, it, vi } from "vitest";
import { createUpdaterController, updateInProgress, updaterEnabled, UPDATE_INTERVAL_MS, type UpdateResource } from "./updater-controller";

function fixture(enabled = true) {
  const update: UpdateResource = { version: "2.9.1", close: vi.fn().mockResolvedValue(undefined), downloadAndInstall: vi.fn().mockResolvedValue(undefined) };
  const backend = { check: vi.fn().mockResolvedValue(update), relaunch: vi.fn().mockResolvedValue(undefined) };
  const controller = createUpdaterController(enabled, "2.9.0", backend);
  controller.start();
  return { update, backend, controller };
}

describe("desktop updater", () => {
  it("runs only in packaged Tauri, not browser or dev", async () => {
    expect(updaterEnabled(true, false)).toBe(true);
    expect(updaterEnabled(true, true)).toBe(false);
    expect(updaterEnabled(false, false)).toBe(false);
    expect(UPDATE_INTERVAL_MS).toBe(21_600_000);
    const { controller, backend } = fixture(false);
    await controller.checkForUpdates(true);
    await controller.install();
    expect(backend.check).not.toHaveBeenCalled();
    expect(backend.relaunch).not.toHaveBeenCalled();
  });

  it("shows availability, remembers Later for the launch, and allows manual rechecking", async () => {
    const { controller, backend, update } = fixture();
    await controller.checkForUpdates();
    expect(controller.getSnapshot()).toMatchObject({ phase: "available", version: "2.9.1", visible: true });
    controller.later();
    backend.check.mockResolvedValue({ ...update, version: "2.9.2" });
    await controller.checkForUpdates();
    expect(controller.getSnapshot().visible).toBe(false);
    expect(update.close).toHaveBeenCalledOnce();
    await controller.checkForUpdates(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: "available", version: "2.9.2", visible: true });
    backend.check.mockResolvedValue(null);
    await controller.checkForUpdates(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: "up-to-date", currentVersion: "2.9.0", visible: true });
  });

  it("keeps background failures quiet and makes manual failures retryable", async () => {
    const { controller, backend } = fixture();
    backend.check.mockRejectedValueOnce(new Error("network details"));
    await controller.checkForUpdates();
    expect(controller.getSnapshot().visible).toBe(false);
    backend.check.mockRejectedValueOnce(new Error("private diagnostic"));
    await controller.checkForUpdates(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", retry: "check", visible: true });
    expect(controller.getSnapshot().message).not.toContain("private diagnostic");
    await controller.retry();
    expect(controller.getSnapshot().phase).toBe("available");
  });

  it("reports byte progress, prevents overlapping operations and restarts only after installation", async () => {
    const { controller, backend, update } = fixture();
    await controller.checkForUpdates();
    const seen: string[] = [];
    const unsubscribe = controller.subscribe(() => seen.push(controller.getSnapshot().phase));
    vi.mocked(update.downloadAndInstall).mockImplementation(async event => {
      event({ event: "Started", data: { contentLength: 100 } });
      event({ event: "Progress", data: { chunkLength: 40 } });
      expect(controller.getSnapshot()).toMatchObject({ downloadedBytes: 40, totalBytes: 100 });
      expect(updateInProgress(controller.getSnapshot())).toBe(true);
      await controller.checkForUpdates(true);
      await controller.install();
      expect(backend.relaunch).not.toHaveBeenCalled();
      event({ event: "Progress", data: { chunkLength: 60 } });
      event({ event: "Finished" });
      expect(controller.getSnapshot()).toMatchObject({ phase: "installing", downloadedBytes: 100 });
    });
    await controller.install();
    expect(backend.check).toHaveBeenCalledOnce();
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(backend.relaunch).toHaveBeenCalledOnce();
    expect(seen).toContain("restarting");
    unsubscribe();
  });

  it("does not relaunch when signature verification or installation fails, and retries with fresh metadata", async () => {
    const { controller, backend, update } = fixture();
    await controller.checkForUpdates();
    vi.mocked(update.downloadAndInstall).mockRejectedValueOnce(new Error("invalid signature"));
    await controller.install();
    expect(backend.relaunch).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", retry: "install" });
    const fresh = { ...update, close: vi.fn().mockResolvedValue(undefined), downloadAndInstall: vi.fn().mockResolvedValue(undefined) };
    backend.check.mockResolvedValue(fresh);
    await controller.retry();
    expect(fresh.downloadAndInstall).toHaveBeenCalledOnce();
    expect(backend.relaunch).toHaveBeenCalledOnce();
  });

  it("retries a failed restart without installing again", async () => {
    const { controller, backend, update } = fixture();
    await controller.checkForUpdates();
    backend.relaunch.mockRejectedValueOnce(new Error("restart failed"));
    await controller.install();
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", retry: "restart" });
    await controller.checkForUpdates(true);
    await controller.retry();
    expect(backend.check).toHaveBeenCalledOnce();
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(backend.relaunch).toHaveBeenCalledTimes(2);
  });

  it("handles unknown content length and closes a result arriving after unmount", async () => {
    const { controller, backend, update } = fixture();
    let resolve!: (value: UpdateResource) => void;
    backend.check.mockReturnValue(new Promise<UpdateResource>(r => { resolve = r; }));
    const pending = controller.checkForUpdates();
    controller.stop();
    resolve(update);
    await pending;
    expect(update.close).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().visible).toBe(false);
  });
});
