import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { VITE_CONFIG_PATH, writeClientEntry, writeShell, writeViteConfig, writeWorkerEntry, writeWranglerConfig } from "./generate";

/** Runs the app locally: the Worker in workerd with real bindings, the client with hot reload. */
const rootDir = process.cwd();
const manifest = await Bun.file(resolve(rootDir, "package.json")).json();
const workerName = String(manifest.name).replace(/^@/, "").replace(/[^a-z0-9-]/gi, "-");

await writeWranglerConfig(rootDir, workerName);
await writeShell(rootDir, "Jive");
await writeClientEntry(rootDir);
await writeWorkerEntry(rootDir);
await writeViteConfig(rootDir);

const vite = spawnSync("bunx", ["vite", "dev", "--config", VITE_CONFIG_PATH], {
  stdio: "inherit",
  cwd: rootDir,
});
process.exit(vite.status ?? 1);
