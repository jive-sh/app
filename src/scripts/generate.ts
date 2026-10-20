import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { OUTDIR, SHELL_DIR, VITE_OUTDIR } from "./constants";

/**
 * Everything the app needs that is derivable from its conventions: the Worker configuration, the
 * app shell, the client entry, the Worker entry, and Vite's config. None of it carries decisions of
 * its own, so it is generated into dist rather than kept in src, where it would be boilerplate to
 * maintain by hand.
 *
 * Writes the Worker configuration the Cloudflare Vite plugin reads. Generated rather than checked
 * in, so the Worker entry, the asset routing and the app name are stated once in code — but it is
 * needed before `vite dev`, not just before a deploy, because the plugin reads it to run the Worker
 * locally. Paths inside it are relative to this file's own directory.
 */

export const WRANGLER_CONFIG_PATH = `${OUTDIR}/wrangler.jsonc`;
export const SHELL_PATH = `${OUTDIR}/${SHELL_DIR}/index.html`;
export const VITE_CONFIG_PATH = `${OUTDIR}/vite.config.ts`;
export const WORKER_ENTRY = "worker.ts";
export const CLIENT_ENTRY = "client.tsx";

/**
 * The Worker's entry. It holds nothing but the composition root: the handler and the layer it runs
 * over are both in src, where they are typechecked and tested.
 */
const WORKER = `import { makeFetchHandler } from "../src/server/handler";
import { cloudflareLayer } from "../src/server/cloudflare";

const { fetch } = makeFetchHandler(cloudflareLayer);

export default { fetch };
`;

/** The client entry: mounts the page tree into the shell. */
const CLIENT = `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Page from "../../src/pages/index";

const root = document.getElementById("root");
if (!root) throw new Error("the app shell is missing its #root element");

createRoot(root).render(<StrictMode><Page /></StrictMode>);
`;

export async function writeWorkerEntry(rootDir: string): Promise<string> {
  const path = resolve(rootDir, OUTDIR, WORKER_ENTRY);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, WORKER);
  return path;
}

export async function writeClientEntry(rootDir: string): Promise<string> {
  const path = resolve(rootDir, OUTDIR, SHELL_DIR, CLIENT_ENTRY);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, CLIENT);
  return path;
}

/**
 * Vite's config as a generated artifact. Vite's programmatic API does not resolve under Bun
 * (`vite/module-runner`), so the CLI is used and pointed at this file; it re-exports the real
 * configuration from source rather than restating it.
 */
export async function writeViteConfig(rootDir: string): Promise<string> {
  const path = resolve(rootDir, VITE_CONFIG_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `import { viteConfig } from "../src/scripts/vite-config";\n\nexport default viteConfig(${JSON.stringify(rootDir)});\n`);
  return path;
}

/**
 * The app shell. Generated rather than checked in: it carries no content of its own, only the mount
 * point and the entry Vite rewrites into hashed script and style tags.
 */
const SHELL = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <style>
      html, body, #root { height: 100%; margin: 0; }
      body { font-family: system-ui, -apple-system, sans-serif; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./client.tsx"></script>
  </body>
</html>
`;

export async function writeShell(rootDir: string, title: string): Promise<string> {
  const path = resolve(rootDir, SHELL_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, SHELL(title));
  return path;
}

export async function writeWranglerConfig(rootDir: string, name: string): Promise<string> {
  const path = resolve(rootDir, WRANGLER_CONFIG_PATH);
  await mkdir(resolve(rootDir, OUTDIR), { recursive: true });
  await writeFile(path, `${JSON.stringify({
    name,
    main: `./${WORKER_ENTRY}`,
    compatibility_date: "2026-09-01",
    compatibility_flags: ["nodejs_compat"],
    assets: {
      directory: `./${VITE_OUTDIR}/client`,
      not_found_handling: "single-page-application",
      // Bound rather than placed in front of the Worker, because the Worker now sees every request and
      // serves assets itself. Asset routing cannot be made conditional on the Host, and whether a request
      // is for the API depends on the host when the API has a domain of its own.
      binding: "ASSETS",
      run_worker_first: true,
    },
    // The binding names are the contract with src/bindings.ts. Locally, Wrangler creates both from
    // these declarations; a deployment replaces the ids with the ones its resources actually have.
    d1_databases: [{ binding: "DB", database_name: `${name}-db`, database_id: LOCAL_RESOURCE_ID }],
    kv_namespaces: [{ binding: "EPHEMERAL", id: LOCAL_RESOURCE_ID }],
    vars: {
      // Both faces on one host locally, which is the same-origin mode. A deployment sets these to its own
      // hostnames, and setting them to different ones is what turns on the cross-origin behaviour.
      WEBSITE_DOMAIN: LOCAL_HOST,
      API_DOMAIN: LOCAL_HOST,
      // A development-only key, published here on purpose: it seals nothing that matters, and a
      // generated one would make every restart unable to read the previous run's connections. A
      // deployment sets this as a secret, never as a var.
      CONNECTION_KEY: LOCAL_CONNECTION_KEY,
    },
  }, null, 2)}\n`);
  return path;
}

/**
 * Placeholder resource id. Wrangler only needs a well-formed value to create local D1 and KV state;
 * nothing reaches a real account until a deployment substitutes the ids its resources have.
 */
const LOCAL_RESOURCE_ID = "00000000000000000000000000000000";

/**
 * The host local development is served on, which is also what the WebAuthn relying party is derived from.
 * `localhost` is the one domain browsers treat as a secure context without TLS, so passkeys work here and
 * nowhere else over http — and a credential created here cannot be used against a deployment, which is the
 * intended behaviour.
 */
const LOCAL_HOST = "localhost:5173";

/** 32 bytes of the byte 7, base64, at key version 1. Readable on purpose: it is not a secret. */
const LOCAL_CONNECTION_KEY = `1:${Buffer.from(new Uint8Array(32).fill(7)).toString("base64")}`;

if (import.meta.main) {
  const rootDir = process.cwd();
  const manifest = await Bun.file(resolve(rootDir, "package.json")).json();
  const name = String(manifest.name).replace(/^@/, "").replace(/[^a-z0-9-]/gi, "-");
  console.error(`Wrote ${await writeWranglerConfig(rootDir, name)}`);
  console.error(`Wrote ${await writeShell(rootDir, "Jive")}`);
  console.error(`Wrote ${await writeClientEntry(rootDir)}`);
  console.error(`Wrote ${await writeWorkerEntry(rootDir)}`);
}
