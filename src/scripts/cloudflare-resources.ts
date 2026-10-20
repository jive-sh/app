/**
 * Creates the Worker's stateful bindings if they are not already there, and reports their ids.
 *
 * Both calls are idempotent by lookup-then-create rather than by a create that tolerates a conflict, because
 * a D1 database is not something to risk creating twice: the second one would be empty, bind successfully,
 * and serve an app with no data in it.
 */

const API = "https://api.cloudflare.com/client/v4";

interface CloudflareResponse<Result> {
  readonly success: boolean;
  readonly errors: ReadonlyArray<{ readonly code: number; readonly message: string }>;
  readonly result: Result;
}

export class CloudflareResourceError extends Error {}

const call = async <Result>(
  token: string,
  path: string,
  init?: { readonly method: string; readonly body: unknown },
): Promise<Result> => {
  const response = await fetch(`${API}${path}`, {
    method: init?.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(init === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const body = await response.json() as CloudflareResponse<Result>;
  if (!response.ok || !body.success) {
    const detail = (body.errors ?? []).map((error) => `${error.code}: ${error.message}`).join("; ");
    throw new CloudflareResourceError(`Cloudflare ${init?.method ?? "GET"} ${path} returned ${response.status}${detail ? ` — ${detail}` : ""}`);
  }
  return body.result;
};

export interface Resources {
  readonly d1DatabaseId: string;
  readonly kvNamespaceId: string;
  /** True when this run created something, which is worth saying out loud in a deploy log. */
  readonly created: ReadonlyArray<string>;
}

export async function ensureResources(input: {
  readonly token: string;
  readonly accountId: string;
  readonly databaseName: string;
  readonly namespaceTitle: string;
}): Promise<Resources> {
  const created: Array<string> = [];

  const databases = await call<ReadonlyArray<{ readonly uuid: string; readonly name: string }>>(
    input.token,
    `/accounts/${input.accountId}/d1/database?name=${encodeURIComponent(input.databaseName)}&per_page=50`,
  );
  // The name filter is a prefix search, so the exact name still has to be picked out of the results.
  let database = databases.find((candidate) => candidate.name === input.databaseName);
  if (database === undefined) {
    database = await call<{ readonly uuid: string; readonly name: string }>(
      input.token,
      `/accounts/${input.accountId}/d1/database`,
      { method: "POST", body: { name: input.databaseName } },
    );
    created.push(`D1 database ${input.databaseName}`);
  }

  const namespaces = await call<ReadonlyArray<{ readonly id: string; readonly title: string }>>(
    input.token,
    `/accounts/${input.accountId}/storage/kv/namespaces?per_page=100`,
  );
  let namespace = namespaces.find((candidate) => candidate.title === input.namespaceTitle);
  if (namespace === undefined) {
    namespace = await call<{ readonly id: string; readonly title: string }>(
      input.token,
      `/accounts/${input.accountId}/storage/kv/namespaces`,
      { method: "POST", body: { title: input.namespaceTitle } },
    );
    created.push(`KV namespace ${input.namespaceTitle}`);
  }

  return { d1DatabaseId: database.uuid, kvNamespaceId: namespace.id, created };
}
