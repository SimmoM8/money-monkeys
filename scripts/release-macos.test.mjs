import test from "node:test";
import assert from "node:assert/strict";
import { validateVersion, releaseNotes, verifyReleaseManifest } from "./release-macos.mjs";

test("validate all application versions, including Cargo.lock and Expo", () => {
  const read = path => {
    if (path.endsWith("Cargo.toml")) return '[package]\nname = "money-monkeys-desktop"\nversion = "2.9.0"\n';
    if (path.endsWith("Cargo.lock")) return 'version = 4\n[[package]]\nname = "money-monkeys-desktop"\nversion = "2.9.0"\n';
    return JSON.stringify({ version: "2.9.0", expo: { version: "2.9.0" } });
  };
  assert.equal(validateVersion(read), "2.9.0");
  assert.throws(() => validateVersion(path => path.endsWith("Cargo.lock") ? read(path).replace("2.9.0", "2.8.0") : read(path)), /Cargo.lock/);
  assert.throws(() => validateVersion(path => path === "apps/mobile/app.json" ? '{"expo":{"version":"2.8.0"}}' : read(path)), /Expo/);
});

test("extract only the matching release notes", () => {
  const changelog = "# Changelog\n\n## 2.9.0 — Updates\n- New updater.\n- No migration.\n\n## 2.8.0 — Previous\n- Old note.";
  assert.equal(releaseNotes(changelog, "2.9.0"), "- New updater.\n- No migration.");
  assert.throws(() => releaseNotes(changelog, "3.0.0"), /Missing CHANGELOG/);
});

test("verify both platform entries, matching signatures and published assets", () => {
  const repository = "Example/test";
  const tag = "v2.9.0";
  const archive = "Example_universal.app.tar.gz";
  const entry = { signature: "synthetic-signature", url: "https://github.com/" + repository + "/releases/download/" + tag + "/" + archive };
  const manifest = { version: "2.9.0", platforms: { "darwin-aarch64": entry, "darwin-x86_64": { ...entry } } };
  const release = { tagName: tag, isDraft: false, isPrerelease: false, assets: ["latest.json", "Example.dmg", archive, archive + ".sig"].map(name => ({ name })) };
  const verify = (r = release, m = manifest, signature = entry.signature) => verifyReleaseManifest(r, m, tag, repository, () => signature);
  assert.equal(verify(), archive);
  assert.throws(() => verify({ ...release, isDraft: true }), /published stable/);
  assert.throws(() => verify(release, { ...manifest, version: "2.8.0" }), /version mismatch/);
  assert.throws(() => verify(release, { ...manifest, platforms: { "darwin-aarch64": entry } }), /darwin-x86_64/);
  assert.throws(() => verify(release, manifest, "different"), /signature does not match/);
  assert.throws(() => verify(release, { ...manifest, platforms: { ...manifest.platforms, "darwin-x86_64": { ...entry, url: "https://evil.example/Example.app.tar.gz" } } }), /Unexpected updater URL/);
  const other = "Other.app.tar.gz";
  assert.throws(() => verify({ ...release, assets: [...release.assets, { name: other }, { name: other + ".sig" }] }, { ...manifest, platforms: { ...manifest.platforms, "darwin-x86_64": { ...entry, url: entry.url.replace(archive, other) } } }), /same signed universal archive/);
});
