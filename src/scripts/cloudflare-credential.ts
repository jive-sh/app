import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";

/**
 * The credential a deploy runs under.
 *
 * In CI that is `CLOUDFLARE_API_TOKEN`. On a developer's machine it is whatever `wrangler login` stored, so
 * that deploying locally needs no token minted by hand — the same reason the sealing key is generated rather
 * than configured.
 *
 * The distinction matters beyond where the value comes from: an OAuth access token authenticates REST calls
 * but is not what `CLOUDFLARE_API_TOKEN` means to wrangler, so wrangler has to be left to read its own stored
 * login instead of being handed this one.
 */

export interface CloudflareCredential {
  /** Bearer token for direct REST calls. */
  readonly token: string;
  readonly source: "api-token" | "wrangler-login";
}

const WRANGLER_CONFIGS = [
  "Library/Preferences/.wrangler/config/default.toml",
  ".wrangler/config/default.toml",
  ".config/.wrangler/config/default.toml",
];

export async function cloudflareCredential(): Promise<CloudflareCredential | undefined> {
  const fromEnv = process.env["CLOUDFLARE_API_TOKEN"];
  if (fromEnv) return { token: fromEnv, source: "api-token" };

  for (const relative of WRANGLER_CONFIGS) {
    try {
      const contents = await readFile(resolve(homedir(), relative), "utf-8");
      const token = /oauth_token\s*=\s*"([^"]+)"/.exec(contents)?.[1];
      if (token) return { token, source: "wrangler-login" };
    } catch {
      // Absent or unreadable: try the next location, and fall through to undefined if none has one.
    }
  }
  return undefined;
}

/**
 * Environment for a wrangler invocation. A stored login is already wrangler's own, so it is left alone;
 * handing it an OAuth token under the API-token variable would make it reject a credential it already has.
 */
export const wranglerEnv = (
  credential: CloudflareCredential,
  accountId: string,
): NodeJS.ProcessEnv => ({
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: accountId,
  ...(credential.source === "api-token" ? { CLOUDFLARE_API_TOKEN: credential.token } : {}),
});
