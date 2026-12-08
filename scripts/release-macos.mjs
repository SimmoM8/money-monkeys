import { readFileSync, appendFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const VERSION = /^\d+\.\d+\.\d+$/;
const JSON_MANIFESTS = ["packages/core/package.json", "packages/cli/package.json",
  "apps/desktop/package.json", "apps/mobile/package.json", "apps/desktop/src-tauri/tauri.conf.json"];

export function validateVersion(read) {
  const version = JSON.parse(read("package.json")).version;
  if (typeof version !== "string" || !VERSION.test(version)) throw Error("Invalid release version");
  for (const path of JSON_MANIFESTS) {
    if (JSON.parse(read(path)).version !== version) throw Error("Version mismatch: " + path);
  }
  if (JSON.parse(read("apps/mobile/app.json")).expo.version !== version) throw Error("Expo version mismatch");
  const cargo = read("apps/desktop/src-tauri/Cargo.toml").split(/^\[/m)[1] ?? "";
  if (!cargo.split("\n").includes('version = "' + version + '"')) throw Error("Cargo version mismatch");
  const lock = read("apps/desktop/src-tauri/Cargo.lock");
  const app = lock.split("[[package]]").find(section => section.includes('name = "money-monkeys-desktop"\n'));
  if (!app?.split("\n").includes('version = "' + version + '"')) throw Error("Cargo.lock version mismatch");
  return version;
}

export function releaseNotes(changelog, version) {
  if (!VERSION.test(version)) throw Error("Invalid release version");
  const sections = changelog.split(/^## /m);
  const section = sections.find(s => s.startsWith(version + " — ") || s.startsWith(version + "\n"));
  const body = section?.slice(section.indexOf("\n") + 1).trim();
  if (!body) throw Error("Missing CHANGELOG section for " + version);
  return body;
}

export function verifyReleaseManifest(release, manifest, tag, repository, readSignature) {
  if (!tag.startsWith("v") || !VERSION.test(tag.slice(1)) ||
      release.tagName !== tag || release.isDraft !== false || release.isPrerelease !== false) {
    throw Error("Expected a published stable release for " + tag);
  }
  if (manifest.version !== tag.slice(1)) throw Error("Updater manifest version mismatch");
  const names = new Set(release.assets.map(a => a.name));
  if (!names.has("latest.json") || ![...names].some(name => name.endsWith(".dmg"))) throw Error("Missing DMG or latest.json");
  const entries = ["darwin-aarch64", "darwin-x86_64"].map(platform => {
    const entry = manifest.platforms?.[platform];
    if (typeof entry?.signature !== "string" || !entry.signature.trim() || typeof entry.url !== "string") {
      throw Error("Missing signed updater for " + platform);
    }
    const url = new URL(entry.url);
    if (!/^https:\/\/(?:github\.com|api\.github\.com)\//i.test(entry.url) ||
        /[\s\\?#]/.test(entry.url) || url.username || url.password) throw Error("Unexpected updater URL");

    const prefix = "/" + repository + "/releases/download/" + tag + "/";
    const apiPrefix = "/repos/" + repository + "/releases/assets/";
    let archive;
    if (url.origin === "https://github.com" &&
        url.pathname.toLowerCase().startsWith(prefix.toLowerCase())) {
      archive = decodeURIComponent(url.pathname.slice(prefix.length));
    } else if (url.origin === "https://api.github.com" &&
        url.pathname.toLowerCase().startsWith(apiPrefix.toLowerCase())) {
      const id = url.pathname.slice(apiPrefix.length);
      if (!/^[1-9]\d*$/.test(id)) throw Error("Unexpected updater URL");
      // Resolve only against this tag's release assets, never an arbitrary repository asset.
      const matches = release.assets.filter(asset => String(asset.id) === id);
      if (matches.length !== 1) throw Error("Unknown or ambiguous updater asset ID: " + id);
      archive = matches[0].name;
    } else {
      throw Error("Unexpected updater URL");
    }
    if (typeof archive !== "string" || archive !== basename(archive) || !archive.endsWith(".app.tar.gz") || !names.has(archive) || !names.has(archive + ".sig")) {
      throw Error("Missing archive or signature asset");
    }
    if (readSignature(archive + ".sig").trim() !== entry.signature.trim()) throw Error("Updater signature does not match uploaded signature");
    return { archive, signature: entry.signature.trim() };
  });
  if (entries[0].archive !== entries[1].archive || entries[0].signature !== entries[1].signature) {
    throw Error("Both Mac architectures must use the same signed universal archive");
  }
  return entries[0].archive;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, folder, tag, repository] = process.argv.slice(2);
  if (command === "prepare") {
    const read = path => readFileSync(path, "utf8");
    const version = validateVersion(read);
    const expectedTag = "v" + version;
    if (process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME !== expectedTag) {
      throw Error("Tag does not match app version");
    }
    const body = releaseNotes(read("CHANGELOG.md"), version);
    const delimiter = "notes-" + randomUUID();
    appendFileSync(process.env.GITHUB_OUTPUT, "tag=" + expectedTag + "\nbody<<" + delimiter + "\n" + body + "\n" + delimiter + "\n");
  } else if (command === "verify" && folder && tag && repository) {
    const read = name => readFileSync(resolve(folder, name), "utf8");
    const archive = verifyReleaseManifest(JSON.parse(read("release.json")), JSON.parse(read("latest.json")), tag, repository, read);
    console.log("Verified published manifest and matching signature asset for both Mac architectures: " + archive);
  } else throw Error("Expected prepare or verify");
}
