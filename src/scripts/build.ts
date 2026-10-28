import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { readAppManifest } from "./app-config";
import { layOutClientPackage } from "./client-package";
import { VITE_CONFIG_PATH, writeClientEntry, writeShell, writeViteConfig, writeWorkerEntry, writeWranglerConfig } from "./generate";

/**
 * Produces everything a deploy needs: the Vite build (client assets plus the Worker bundle) and the client
 * package folder. Publishing and resource changes belong to the deploy step.
 *
 * The manifest is read through the validating reader, so a malformed `jive.app-cloudflare` block stops the
 * build rather than surviving to the deploy — the point of failing early being that a build runs on every
 * pull request and a deploy does not.
 */

const rootDir = process.cwd();
const manifest = await readAppManifest(rootDir);
const { domains } = manifest.config;

console.error(`Building ${manifest.name} ${manifest.version}`);
console.error(`Website ${domains.website}, API ${domains.api}${domains.website === domains.api ? " (same origin)" : ""}`);

await writeShell(rootDir, "Jive");
await writeClientEntry(rootDir);
await writeWorkerEntry(rootDir);
await writeWranglerConfig(rootDir, String(manifest.name).replace(/^@/, "").replace(/[^a-z0-9-]/gi, "-"));

await writeViteConfig(rootDir);
const vite = spawnSync("bunx", ["vite", "build", "--config", VITE_CONFIG_PATH], { stdio: "inherit", cwd: rootDir });
if (vite.status !== 0) {
  console.error("✗ vite build failed");
  process.exit(vite.status ?? 1);
}

const client = await layOutClientPackage({
  rootDir,
  name: manifest.name,
  license: manifest.license,
  ...(manifest.description === undefined ? {} : { description: manifest.description }),
  apiDomain: domains.api,
  effectVersion: manifest.effectVersion,
});
console.error(`Laid out ${client.name} in ${resolve(rootDir, "dist", "client")}`);
console.error("Build complete");
