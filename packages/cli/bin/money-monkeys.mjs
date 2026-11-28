#!/usr/bin/env node
import { tsImport } from "tsx/esm/api";

try {
  const { main } = await tsImport("../src/main.ts", import.meta.url);
  await main(process.argv.slice(2));
} catch {
  const message = "CLI startup failed. Install workspace dependencies and try again.";
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify({ ok: false, error: message }) + "\n");
  } else {
    process.stderr.write(message + "\n");
  }
  process.exitCode = 1;
}
