/**
 * The parts of the Cloudflare runtime this app touches, declared structurally rather than by
 * depending on the full worker type package. Keeping the surface this small is what makes the
 * in-process test implementations honest: there is nothing else for them to fake.
 */

export interface D1PreparedStatement {
  bind(...params: ReadonlyArray<unknown>): D1PreparedStatement;
  all<Row = Record<string, unknown>>(): Promise<{ readonly results: ReadonlyArray<Row> }>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: ReadonlyArray<D1PreparedStatement>): Promise<unknown>;
}

/** Cloudflare's static-asset layer, bound so the Worker can serve the built client itself. */
export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { readonly expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * Bindings and secrets the Worker is deployed with. The names are the contract between this file and
 * the generated `wrangler.jsonc`, so a rename has to happen in both places.
 */
export interface WorkerEnv {
  /** The relational database: accounts, projects, integrations, connections, sessions. */
  readonly DB: D1Database;
  /** Expiring state: WebAuthn challenges and their spent-challenge records. */
  readonly EPHEMERAL: KVNamespace;
  /** The built client. The Worker serves every request, so it fetches assets rather than being bypassed. */
  readonly ASSETS: Fetcher;
  /** Base64 AES-256-GCM key sealing connection payloads, as `<version>:<base64 key>`. */
  readonly CONNECTION_KEY: string;
  /**
   * Host the client is served from, with a port in development — `jive.sh`, or `localhost:5173`.
   *
   * This is also what the WebAuthn relying party is derived from, because a passkey is bound to the domain
   * of the page that created it. Set per environment rather than baked into the build: one artifact is built
   * and deployed to several environments, which do not share a hostname.
   */
  readonly WEBSITE_DOMAIN: string;
  /**
   * Host the API is served from. Equal to `WEBSITE_DOMAIN` to serve both from one origin, or a different
   * host to split them — in which case the API answers cross-origin requests from the website.
   */
  readonly API_DOMAIN: string;
}
