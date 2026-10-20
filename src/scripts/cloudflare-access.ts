/**
 * Confirms, before a deploy does anything, that the credentials it is running under can actually configure
 * the domains this app claims.
 *
 * A deploy that lacks zone access does not fail cleanly: it creates the Worker, then fails attaching the
 * hostname, leaving a deployment nobody can reach under a name that still points elsewhere. Checking first
 * turns that into a refusal with the zone named in it.
 */

const API = "https://api.cloudflare.com/client/v4";

interface CloudflareResponse<Result> {
  readonly success: boolean;
  readonly errors: ReadonlyArray<{ readonly code: number; readonly message: string }>;
  readonly result: Result;
}

interface Zone {
  readonly id: string;
  readonly name: string;
  readonly account: { readonly id: string; readonly name: string };
}

export interface DomainAccess {
  readonly hostname: string;
  /** The zone this hostname sits in, as Cloudflare reports it. */
  readonly zone: Zone;
}

export class CloudflareAccessError extends Error {}

const call = async <Result>(token: string, path: string): Promise<Result> => {
  const response = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  });
  const body = await response.json() as CloudflareResponse<Result>;
  if (!response.ok || !body.success) {
    const detail = (body.errors ?? []).map((error) => `${error.code}: ${error.message}`).join("; ");
    throw new CloudflareAccessError(`Cloudflare ${path} returned ${response.status}${detail ? ` — ${detail}` : ""}`);
  }
  return body.result;
};

/**
 * Every zone the token can see. Paged, because a token scoped to "all zones" on a large account returns more
 * than one page and a hostname matched against a truncated list would look unreachable.
 */
const allZones = async (token: string): Promise<ReadonlyArray<Zone>> => {
  const zones: Array<Zone> = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = await call<ReadonlyArray<Zone>>(token, `/zones?per_page=50&page=${page}`);
    zones.push(...batch);
    if (batch.length < 50) break;
  }
  return zones;
};

/**
 * The zone a hostname belongs to: the longest zone name that the hostname equals or ends with, so
 * `api.jive.sh` matches `jive.sh` and never the unrelated `ive.sh`.
 */
const zoneFor = (hostname: string, zones: ReadonlyArray<Zone>): Zone | undefined =>
  zones
    .filter((zone) => hostname === zone.name || hostname.endsWith(`.${zone.name}`))
    .sort((left, right) => right.name.length - left.name.length)[0];

export async function verifyDomainAccess(input: {
  readonly token: string;
  readonly hostnames: ReadonlyArray<string>;
  /**
   * Whether the credential is an API token. `/user/tokens/verify` exists only for those and rejects an OAuth
   * login outright, so it is skipped for one — at no real cost, since listing the zones below is the check
   * that actually matters and a dead credential cannot pass it either.
   */
  readonly isApiToken: boolean;
}): Promise<ReadonlyArray<DomainAccess>> {
  if (input.isApiToken) {
    const status = await call<{ readonly status: string }>(input.token, "/user/tokens/verify");
    if (status.status !== "active") {
      throw new CloudflareAccessError(`The Cloudflare API token is ${status.status}, not active`);
    }
  }

  const zones = await allZones(input.token);
  const resolved: Array<DomainAccess> = [];
  const unreachable: Array<string> = [];
  for (const hostname of input.hostnames) {
    const zone = zoneFor(hostname, zones);
    if (zone === undefined) unreachable.push(hostname);
    else resolved.push({ hostname, zone });
  }

  if (unreachable.length > 0) {
    // Listing what the token *can* see is the fastest route to the real cause, which is usually a token
    // scoped to the wrong zone rather than a missing one.
    const visible = zones.length === 0 ? "none" : zones.map((zone) => zone.name).join(", ");
    throw new CloudflareAccessError(
      `This token cannot configure ${unreachable.join(", ")}. Zones it can see: ${visible}. `
      + "Grant it Zone:Read and Workers Routes:Edit on the zone that owns these hostnames.",
    );
  }

  const accounts = new Set(resolved.map((access) => access.zone.account.id));
  if (accounts.size > 1) {
    throw new CloudflareAccessError(
      `These domains live in different Cloudflare accounts (${[...accounts].join(", ")}), which one Worker cannot serve`,
    );
  }
  return resolved;
}
