import test from "node:test";
import assert from "node:assert/strict";
import { checkTauriVersions } from "./check-tauri-versions.mjs";

const versions = {
  tauri: "2.13.0",
  "tauri-plugin-deep-link": "2.6.3",
  "tauri-plugin-process": "2.4.0",
  "tauri-plugin-updater": "2.14.1",
};
const lock = Object.entries(versions).map(([name, version]) =>
  '[[package]]\nname = "' + name + '"\nversion = "' + version + '"\n').join("\n");
const npm = {
  "@tauri-apps/api": "2.13.0",
  "@tauri-apps/cli": "2.13.1",
  "@tauri-apps/plugin-deep-link": "2.6.3",
  "@tauri-apps/plugin-process": "2.4.0",
  "@tauri-apps/plugin-updater": "2.14.1",
};
test("allows matching major/minor including patch differences", () => {
  assert.equal(checkTauriVersions(lock, name => npm[name]).length, 5);
});
test("rejects the original release mismatch, CLI mismatch and plugin mismatch", () => {
  for (const [name, version] of [
    ["@tauri-apps/api", "2.12.5"],
    ["@tauri-apps/cli", "2.12.6"],
    ["@tauri-apps/plugin-updater", "2.13.0"],
  ]) {
    assert.throws(() => checkTauriVersions(lock, key => key === name ? version : npm[key]), /Tauri version mismatch/);
  }
});
test("rejects missing or ambiguous locked crates and missing npm versions", () => {
  assert.throws(() => checkTauriVersions("", name => npm[name]), /exactly one/);
  assert.throws(() => checkTauriVersions(lock + '\n[[package]]\nname = "tauri"\nversion = "2.12.0"\n', name => npm[name]), /exactly one/);
  assert.throws(() => checkTauriVersions(lock, () => undefined), /stable semantic version/);
});
