import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Authenticates `npm publish` for the duration of a deploy.
 *
 * Nothing else does. The pipeline sets Bun up rather than Node, so no `.npmrc` is written for us the way
 * `actions/setup-node` would, and npm does not read `NPM_TOKEN` on its own — without this, publishing fails
 * with a 401 that reads like a permissions problem rather than a missing credential.
 *
 * The file is written next to the package being published, used, and removed, so the token is on disk for as
 * short a time as possible and never in a committed file.
 */

const REGISTRY = "registry.npmjs.org";

export async function withNpmAuth<Result>(
  input: { readonly rootDir: string; readonly token: string },
  run: () => Promise<Result>,
): Promise<Result> {
  const path = resolve(input.rootDir, ".npmrc");
  await writeFile(path, `//${REGISTRY}/:_authToken=${input.token}\n`, { mode: 0o600 });
  try {
    return await run();
  } finally {
    await rm(path, { force: true });
  }
}
