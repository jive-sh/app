import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Domains } from "./app-config";
import { OUTDIR, VITE_OUTDIR } from "./constants";

/**
 * Turns the build's Worker configuration into a deployable one.
 *
 * The Cloudflare Vite plugin emits a complete, deploy-ready config next to the Worker bundle — but built from
 * the local one, so it carries localhost hostnames and placeholder resource ids. Patching that output is what
 * keeps one build deployable to several environments: the bundle is untouched and only the configuration
 * differs, which is the whole reason the domains are runtime vars rather than compiled in.
 */

/** Where the plugin writes it. The directory is the Worker's name as the plugin sanitises it. */
export const builtWorkerConfigPath = (rootDir: string, workerName: string): string =>
  resolve(rootDir, OUTDIR, VITE_OUTDIR, workerName.replaceAll("-", "_"), "wrangler.json");

export async function writeDeployConfig(input: {
  readonly rootDir: string;
  readonly workerName: string;
  readonly environment: string;
  readonly domains: Domains;
  readonly d1DatabaseId: string;
  readonly kvNamespaceId: string;
  /** The zone the hostnames live in, as Cloudflare names it. */
  readonly zoneName: string;
}): Promise<string> {
  const path = builtWorkerConfigPath(input.rootDir, input.workerName);
  const config = JSON.parse(await readFile(path, "utf-8")) as Record<string, unknown>;

  const hosts = [...new Set([input.domains.website, input.domains.api])];
  const zoneName = input.zoneName;
  const vars = { ...(config["vars"] as Record<string, unknown>) };
  // Deliberately dropped rather than overwritten: the development key is a var, and the deployment's is a
  // Worker secret set separately. Leaving a var of the same name would shadow the secret.
  delete vars["CONNECTION_KEY"];

  const deployable = {
    ...config,
    // One Worker per environment, so a Preview deploy cannot overwrite Production.
    name: input.environment.toLowerCase() === "production"
      ? input.workerName
      : `${input.workerName}-${input.environment.toLowerCase()}`,
    vars: { ...vars, WEBSITE_DOMAIN: input.domains.website, API_DOMAIN: input.domains.api },
    d1_databases: [{ binding: "DB", database_name: `${input.workerName}-db`, database_id: input.d1DatabaseId }],
    kv_namespaces: [{ binding: "EPHEMERAL", id: input.kvNamespaceId }],
    /**
     * Routes, not custom domains.
     *
     * A custom domain makes wrangler own the DNS record and certificate, which is tidier — but it refuses a
     * hostname that already has one ("already has externally managed DNS records"), and the only way through
     * is deleting a record that is currently serving the live site. A deploy must not do that on its own.
     *
     * A route attaches to the existing proxied record instead and intercepts before the origin, so nothing in
     * DNS changes. It does require the record to exist and be proxied; if a hostname does not resolve through
     * Cloudflare, add the record (or switch that host to a custom domain) before deploying.
     */
    routes: hosts.map((pattern) => ({ pattern: `${pattern}/*`, zone_name: zoneName })),
  };

  await writeFile(path, `${JSON.stringify(deployable, null, 2)}\n`);
  return path;
}
