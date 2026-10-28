import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CLIENT_PACKAGE_DIR, CLIENT_PACKAGE_SUFFIX, OUTDIR } from "./constants";

/**
 * Lays out the published client package: the API contract plus a typed client derived from it, so
 * any consumer — a CLI, another worker, a browser — talks to this service without hand-writing
 * requests. Only the contract ships; handlers stay in the app.
 */
export async function layOutClientPackage(input: {
  readonly rootDir: string;
  readonly name: string;
  readonly license: string;
  readonly description?: string;
  /** Host the deployed API answers on, from `jive.app-cloudflare.domains`; the client's default base URL. */
  readonly apiDomain: string;
  /** The app's pinned `effect` version; the client's contract and `HttpApiClient` need the same line. */
  readonly effectVersion: string;
}): Promise<{ packageDir: string; name: string }> {
  const packageDir = resolve(input.rootDir, OUTDIR, CLIENT_PACKAGE_DIR);
  const name = `${input.name}${CLIENT_PACKAGE_SUFFIX}`;

  await rm(packageDir, { recursive: true, force: true });
  await mkdir(resolve(packageDir, "src"), { recursive: true });

  // The contract is copied verbatim rather than re-exported from the app, so the published package
  // stands alone.
  await copyFile(
    resolve(input.rootDir, "src", "api", "contract.ts"),
    resolve(packageDir, "src", "contract.ts"),
  );
  await writeFile(resolve(packageDir, "src", "index.ts"), CLIENT_SOURCE(input.apiDomain));
  await writeFile(resolve(packageDir, "package.json"), `${JSON.stringify({
    name,
    // Stamped by the deploy step, which is what knows the environment.
    version: "0.0.0",
    license: input.license,
    ...(input.description === undefined ? {} : { description: `${input.description} — API client` }),
    type: "module",
    main: "./src/index.ts",
    types: "./src/index.ts",
    exports: { ".": { types: "./src/index.ts", import: "./src/index.ts" } },
    files: ["src"],
    peerDependencies: { effect: `^${input.effectVersion}` },
  }, null, 2)}\n`);

  return { packageDir, name };
}

const CLIENT_SOURCE = (apiDomain: string) => `import { HttpApiClient } from "effect/http-api";

export * from "./contract";
import { api } from "./contract";

/** Where this release of the service answers. Baked in at build time from the app's configured domains. */
export const DEFAULT_BASE_URL = "https://${apiDomain}";

/**
 * A typed client for this service, derived from the same contract the server implements. The return type is
 * inferred rather than annotated: naming it means restating the whole API's shape, and the restatement is
 * what goes stale.
 *
 * Pass a base URL to reach a different deployment — a preview, or a local run on http://localhost:5173.
 */
export const make = (baseUrl: string = DEFAULT_BASE_URL) => HttpApiClient.make(api, { baseUrl });
`;
