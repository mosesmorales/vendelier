// Cross-platform launcher for `next dev|start`, shared by both scripts.
// Loads the repository root .env (without overriding variables already set in the shell) so that
// VENDELIER_HOST / VENDELIER_PORT and API_INTERNAL_URL behave the same in dev and start, and then
// honours them without POSIX shell syntax.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export function runNext(command, extraArgs = []) {
  try {
    process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const port = process.env.VENDELIER_PORT ?? "3000";
  const host = process.env.VENDELIER_HOST ?? "127.0.0.1";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    console.error("VENDELIER_PORT must be an integer between 1 and 65535.");
    process.exit(1);
  }

  const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
  const child = spawn(process.execPath, [nextBin, command, ...extraArgs, "-p", port, "-H", host], {
    stdio: "inherit",
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
