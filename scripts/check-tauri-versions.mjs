import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pairs = [
  ["tauri", "@tauri-apps/api"],
  ["tauri", "@tauri-apps/cli"],
  ["tauri-plugin-deep-link", "@tauri-apps/plugin-deep-link"],
  ["tauri-plugin-process", "@tauri-apps/plugin-process"],
  ["tauri-plugin-updater", "@tauri-apps/plugin-updater"],
];

function majorMinor(version) {
  const match = /^(\d+\.\d+)\.\d+$/.exec(version);
  if (!match) throw Error("Expected a stable semantic version, received: " + version);
  return match[1];
}

/** Compare resolved versions, not manifest ranges. No native libraries or network required. */
export function checkTauriVersions(lock, readNpmVersion) {
  const packages = lock.split(/^\[\[package\]\]\s*$/m).slice(1);
  return pairs.map(([crate, npm]) => {
    const versions = packages.flatMap(section => {
      const name = /^name = "([^"]+)"$/m.exec(section)?.[1];
      return name === crate ? [/^version = "([^"]+)"$/m.exec(section)?.[1]] : [];
    });
    if (versions.length !== 1 || !versions[0]) throw Error("Expected exactly one locked Rust crate: " + crate);
    const rust = versions[0], js = readNpmVersion(npm);
    if (majorMinor(rust) !== majorMinor(js)) {
      throw Error("Tauri version mismatch: " + crate + " v" + rust + " / " + npm + " v" + js);
    }
    return crate + " v" + rust + " / " + npm + " v" + js;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const desktop = fileURLToPath(new URL("../apps/desktop/", import.meta.url));
  const lock = readFileSync(resolve(desktop, "src-tauri/Cargo.lock"), "utf8");
  const matches = checkTauriVersions(lock, name =>
    JSON.parse(readFileSync(resolve(desktop, "node_modules", name, "package.json"), "utf8")).version);
  for (const match of matches) console.log(match);
}
