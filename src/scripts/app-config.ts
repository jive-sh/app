import { Schema } from "effect";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * The `jive.app-cloudflare` block of this package's manifest: the few facts about a deployment that cannot
 * be derived from the code. Read by both the build and the deploy, so neither restates a hostname.
 *
 * Validated rather than trusted. A typo in a hostname would otherwise surface as a Worker serving nothing on
 * a domain nobody notices is wrong.
 */

/** A hostname: labels separated by dots, no scheme, no path, no port. */
const Hostname = Schema.NonEmptyString.check(Schema.isPattern(/^(?!-)[a-z0-9-]+(?:\.(?!-)[a-z0-9-]+)+$/));

export const Domains = Schema.Struct({
  /** Where the client is served, and therefore the origin a passkey ceremony runs in. */
  website: Hostname,
  /** Where the API is served. */
  api: Hostname,
});
export type Domains = Schema.Schema.Type<typeof Domains>;

export const AppCloudflareConfig = Schema.Struct({
  domains: Domains,
});
export type AppCloudflareConfig = Schema.Schema.Type<typeof AppCloudflareConfig>;

export interface AppManifest {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly description?: string;
  /** The `effect` version this app pins, which the published client is built against. */
  readonly effectVersion: string;
  readonly config: AppCloudflareConfig;
}

export async function readAppManifest(rootDir: string): Promise<AppManifest> {
  const raw = JSON.parse(await readFile(resolve(rootDir, "package.json"), "utf-8")) as Record<string, unknown>;
  const jive = raw["jive"] as Record<string, unknown> | undefined;
  const config = Schema.decodeUnknownSync(AppCloudflareConfig)(jive?.["app-cloudflare"]);
  return {
    name: String(raw["name"]),
    version: String(raw["version"]),
    license: String(raw["license"]),
    ...(typeof raw["description"] === "string" ? { description: raw["description"] } : {}),
    effectVersion: String((raw["dependencies"] as Record<string, unknown>)["effect"]),
    config,
  };
}

/**
 * The registrable zone a hostname sits in — `jive.sh` for `api.jive.sh`.
 *
 * This is a guess, not an answer: a public-suffix list is what distinguishes `example.co.uk` from
 * `api.example.com`, and we have none. It is only used to phrase an error message; which zones exist is
 * resolved against Cloudflare itself by matching the longest zone the token can see.
 */
export function likelyZone(hostname: string): string {
  const labels = hostname.split(".");
  return labels.length <= 2 ? hostname : labels.slice(-2).join(".");
}

/** Every distinct hostname a deployment serves. */
export function hostnames(domains: Domains): ReadonlyArray<string> {
  return [...new Set([domains.website, domains.api])];
}
