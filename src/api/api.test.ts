import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { statements } from "./contract";
import { challengeOf, makeTestApi, type TestApi } from "../testing/harness";

/**
 * The API end to end, over the real router, modules, and database.
 *
 * The WebAuthn module is faked — a real ceremony needs an authenticator and a person — but everything the
 * fake does not do is the point of these tests: that a challenge is spent once, that a signature is bound
 * to a single statement, and that authority is checked before any of it.
 */

let api: TestApi;

beforeEach(() => {
  api = makeTestApi();
});

afterEach(async () => {
  await api.dispose();
});

interface Registered {
  readonly token: string;
  readonly accountId: string;
  readonly projectId: string;
  readonly credentialId: string;
  /** Derived by the server from the account id, not chosen here. */
  readonly username: string;
  readonly projectNickname: string;
}

/**
 * Registers an account and returns its first session. Two calls, as a real client makes, and no username —
 * `who` only names the fake credential so that several accounts in one test stay distinguishable.
 */
const register = async (who: string): Promise<Registered> => {
  const options = await api.call("POST", "/api/auth/registration/options");
  expect(options.status).toBe(200);

  const credentialId = `test-${who}-1`;
  const registered = await api.call<{
    readonly account: { readonly accountId: string; readonly username: string };
    readonly project: { readonly projectId: string; readonly nickname: string };
    readonly session: { readonly token: string };
  }>("POST", "/api/auth/registration", {
    body: { challenge: challengeOf(options.body), response: { id: credentialId } },
  });
  expect(registered.status).toBe(200);

  return {
    token: registered.body.session.token,
    accountId: registered.body.account.accountId,
    projectId: registered.body.project.projectId,
    credentialId,
    username: registered.body.account.username,
    projectNickname: registered.body.project.nickname,
  };
};

/** Obtains a step-up signature for exactly the statement the server will recompute. */
const stepUp = async (account: Registered, statement: string): Promise<{ challenge: string; response: unknown }> => {
  const options = await api.call("POST", "/api/step-up/options", { token: account.token, body: { statement } });
  expect(options.status).toBe(200);
  return { challenge: challengeOf(options.body), response: { id: account.credentialId } };
};

describe("health", () => {
  it("needs no credential", async () => {
    const response = await api.call<{ readonly status: string }>("GET", "/api/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });
});

describe("registration and sign-in", () => {
  it("creates an account, a first project, and a session", async () => {
    const account = await register("alex");

    const whoami = await api.call<{
      readonly account: { readonly username: string };
      readonly passkeys: ReadonlyArray<{ readonly credentialId: string }>;
    }>("GET", "/api/account", { token: account.token });

    expect(whoami.status).toBe(200);
    // Three words derived from the account id, with no input from the caller.
    expect(whoami.body.account.username).toBe(account.username);
    expect(account.username).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
    expect(whoami.body.passkeys.map((passkey) => passkey.credentialId)).toEqual([account.credentialId]);

    const projects = await api.call<ReadonlyArray<{ readonly role: string }>>("GET", "/api/projects", { token: account.token });
    expect(projects.body.map((membership) => membership.role)).toEqual(["owner"]);
  });

  it("gives two accounts different derived handles", async () => {
    const first = await register("alex");
    const second = await register("sam");
    expect(second.username).not.toBe(first.username);
  });

  it("refuses a registration challenge that has already been spent", async () => {
    const options = await api.call("POST", "/api/auth/registration/options");
    const challenge = challengeOf(options.body);
    const first = await api.call("POST", "/api/auth/registration", {
      body: { challenge, response: { id: "test-alex-1" } },
    });
    expect(first.status).toBe(200);

    const replay = await api.call("POST", "/api/auth/registration", {
      body: { challenge, response: { id: "test-alex-2" } },
    });
    expect(replay.status).toBe(401);
  });

  it("signs in with a discoverable passkey", async () => {
    const account = await register("alex");
    const options = await api.call("POST", "/api/auth/session/options");
    const signedIn = await api.call<{ readonly token: string }>("POST", "/api/auth/session", {
      body: { challenge: challengeOf(options.body), response: { id: account.credentialId } },
    });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.token).not.toBe(account.token);

    const whoami = await api.call("GET", "/api/account", { token: signedIn.body.token });
    expect(whoami.status).toBe(200);
  });

  it("rejects an unknown token, and says nothing more about it", async () => {
    const response = await api.call("GET", "/api/account", { token: "jive_not-a-real-token" });
    expect(response.status).toBe(401);
  });
});

describe("step-up", () => {
  it("accepts a signature over the statement the request produces", async () => {
    const account = await register("alex");
    const authorization = await stepUp(account, statements.registerSystemType({
      typeName: "package-registry",
      interfacePackage: "@jive-sh/package-registry@1",
    }));

    const registered = await api.call("POST", "/api/system-types", {
      token: account.token,
      body: {
        typeName: "package-registry",
        interfacePackageName: "@jive-sh/package-registry",
        interfacePackageTag: "1",
        stepUp: authorization,
      },
    });
    expect(registered.status).toBe(200);
  });

  it("refuses a signature obtained for a different statement", async () => {
    const account = await register("alex");
    // Signed for one system type, presented on a request that registers another: the server rebuilds the
    // statement from the request, so the hashes cannot match.
    const authorization = await stepUp(account, statements.registerSystemType({
      typeName: "task-board",
      interfacePackage: "@jive-sh/task-board@1",
    }));

    const registered = await api.call("POST", "/api/system-types", {
      token: account.token,
      body: {
        typeName: "package-registry",
        interfacePackageName: "@jive-sh/package-registry",
        interfacePackageTag: "1",
        stepUp: authorization,
      },
    });
    expect(registered.status).toBe(403);
  });

  it("refuses a signature that has already been used", async () => {
    const account = await register("alex");
    const statement = statements.registerSystemType({ typeName: "messaging", interfacePackage: "@jive-sh/messaging@1" });
    const authorization = await stepUp(account, statement);

    const body = {
      typeName: "messaging",
      interfacePackageName: "@jive-sh/messaging",
      interfacePackageTag: "1",
      stepUp: authorization,
    };
    expect((await api.call("POST", "/api/system-types", { token: account.token, body })).status).toBe(200);
    // Same signature, same statement, second time: the challenge is gone, so this is a replay.
    expect((await api.call("POST", "/api/system-types", { token: account.token, body })).status).toBe(403);
  });

  it("refuses a step-up for a passkey another account holds", async () => {
    const alex = await register("alex");
    const sam = await register("sam");

    const statement = statements.registerSystemType({ typeName: "git-repo", interfacePackage: "@jive-sh/git-repo@1" });
    const options = await api.call("POST", "/api/step-up/options", { token: alex.token, body: { statement } });

    const response = await api.call("POST", "/api/system-types", {
      token: alex.token,
      body: {
        typeName: "git-repo",
        interfacePackageName: "@jive-sh/git-repo",
        interfacePackageTag: "1",
        stepUp: { challenge: challengeOf(options.body), response: { id: sam.credentialId } },
      },
    });
    expect(response.status).toBe(403);
  });
});

describe("passkeys", () => {
  it("adds a second passkey, then allows removing the first", async () => {
    const account = await register("alex");

    const options = await api.call("POST", "/api/account/passkeys/options", { token: account.token });
    const authorization = await stepUp(account, statements.addPasskey({ username: account.username }));
    const added = await api.call("POST", "/api/account/passkeys", {
      token: account.token,
      body: {
        challenge: challengeOf(options.body),
        response: { id: "test-alex-2" },
        stepUp: authorization,
      },
    });
    expect(added.status).toBe(200);

    const removal = await stepUp(account, statements.removePasskey({ username: account.username, credentialId: account.credentialId }));
    const removed = await api.call("POST", `/api/account/passkeys/${account.credentialId}/removal`, {
      token: account.token,
      body: { stepUp: removal },
    });
    expect(removed.status).toBe(204);
  });

  it("refuses to remove the only passkey an account has", async () => {
    const account = await register("alex");
    const authorization = await stepUp(account, statements.removePasskey({ username: account.username, credentialId: account.credentialId }));
    const removed = await api.call("POST", `/api/account/passkeys/${account.credentialId}/removal`, {
      token: account.token,
      body: { stepUp: authorization },
    });
    expect(removed.status).toBe(409);
  });
});

/** Registers an account, then registers a system type so integrations have something to point at. */
const withSystemType = async (username: string, typeName: string): Promise<Registered> => {
  const account = await register(username);
  const authorization = await stepUp(account, statements.registerSystemType({
    typeName,
    interfacePackage: `@jive-sh/${typeName}@1`,
  }));
  const registered = await api.call("POST", "/api/system-types", {
    token: account.token,
    body: {
      typeName,
      interfacePackageName: `@jive-sh/${typeName}`,
      interfacePackageTag: "1",
      stepUp: authorization,
    },
  });
  expect(registered.status).toBe(200);
  return account;
};

interface PackageState {
  readonly loadedVersion: string | null;
  readonly lastFetchedAt: string | null;
}

const projectNickname = async (account: Registered): Promise<string> => account.projectNickname;

const createIntegration = async (account: Registered, name: string, typeName: string): Promise<string> => {
  const authorization = await stepUp(account, statements.createIntegration({
    project: await projectNickname(account),
    name,
    implementingPackage: `@jive-sh/${typeName}-impl@1`,
  }));
  const created = await api.call<{ readonly integrationId: string }>(
    "POST",
    `/api/projects/${account.projectId}/integrations`,
    {
      token: account.token,
      body: {
        name,
        typeName,
        implementingPackageName: `@jive-sh/${typeName}-impl`,
        implementingPackageTag: "1",
        stepUp: authorization,
      },
    },
  );
  expect(created.status).toBe(200);
  return created.body.integrationId;
};

describe("projects", () => {
  it("reports another account's project as missing rather than forbidden", async () => {
    const alex = await register("alex");
    const sam = await register("sam");

    const response = await api.call("GET", `/api/projects/${sam.projectId}/members`, { token: alex.token });
    expect(response.status).toBe(404);
  });

  it("adds a member, who may read but not change the project", async () => {
    const alex = await register("alex");
    const sam = await register("sam");

    const added = await api.call("POST", `/api/projects/${alex.projectId}/members`, {
      token: alex.token,
      body: { username: sam.username, role: "member" },
    });
    expect(added.status).toBe(200);

    // Sam signs in: a session is scoped to one project, and theirs is the project they just joined only
    // if they ask for it.
    const options = await api.call("POST", "/api/auth/session/options");
    const signedIn = await api.call<{ readonly token: string }>("POST", "/api/auth/session", {
      body: { challenge: challengeOf(options.body), response: { id: "test-sam-1" }, projectId: alex.projectId },
    });
    expect(signedIn.status).toBe(200);

    expect((await api.call("GET", `/api/projects/${alex.projectId}/members`, { token: signedIn.body.token })).status).toBe(200);
    expect((await api.call("POST", `/api/projects/${alex.projectId}/members`, {
      token: signedIn.body.token,
      body: { username: alex.username, role: "member" },
    })).status).toBe(403);
  });

  it("refuses to remove a project's only owner", async () => {
    const alex = await register("alex");
    const response = await api.call("DELETE", `/api/projects/${alex.projectId}/members/${alex.accountId}`, {
      token: alex.token,
    });
    expect(response.status).toBe(409);
  });
});

describe("packages", () => {
  it("reports a newly registered type as not yet loaded", async () => {
    const account = await withSystemType("alex", "package-registry");
    const types = await api.call<ReadonlyArray<PackageState & { readonly typeName: string }>>(
      "GET",
      "/api/system-types",
      { token: account.token },
    );
    expect(types.status).toBe(200);
    expect(types.body).toHaveLength(1);
    // The packages row is created with the type and left empty: registered, not yet ingested.
    expect(types.body[0]?.loadedVersion).toBeNull();
    expect(types.body[0]?.lastFetchedAt).toBeNull();
  });

  it("shares one package row between a type and an integration naming the same package at the same tag", async () => {
    const account = await withSystemType("alex", "package-registry");
    // The helper names the implementing package `@jive-sh/<type>-impl@1`, so point this one at the
    // interface package instead: two rows referring to one package must not need two package rows.
    const authorization = await stepUp(account, statements.createIntegration({
      project: await projectNickname(account),
      name: "our-npm",
      implementingPackage: "@jive-sh/package-registry@1",
    }));
    const created = await api.call<PackageState>("POST", `/api/projects/${account.projectId}/integrations`, {
      token: account.token,
      body: {
        name: "our-npm",
        typeName: "package-registry",
        implementingPackageName: "@jive-sh/package-registry",
        implementingPackageTag: "1",
        stepUp: authorization,
      },
    });
    expect(created.status).toBe(200);
    expect(created.body.loadedVersion).toBeNull();

    const listed = await api.call<ReadonlyArray<PackageState>>(
      "GET",
      `/api/projects/${account.projectId}/integrations`,
      { token: account.token },
    );
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(listed.body[0]?.lastFetchedAt).toBeNull();
  });
});

describe("integrations and connections", () => {
  it("creates an integration and connects a credential, without ever returning it", async () => {
    const account = await withSystemType("alex", "package-registry");
    const integrationId = await createIntegration(account, "our-npm", "package-registry");

    const authorization = await stepUp(account, statements.connect({
      project: await projectNickname(account),
      integration: "our-npm",
      label: "npm user @alex",
    }));
    const connected = await api.call(
      "POST",
      `/api/projects/${account.projectId}/integrations/${integrationId}/connections`,
      {
        token: account.token,
        body: {
          metadata: { label: "npm user @alex", details: { scopes: "publish" } },
          payload: "npm_secret_token_value",
          personal: true,
          sessionExpiresAt: null,
          sessionIsRenewable: true,
          stepUp: authorization,
        },
      },
    );
    expect(connected.status).toBe(200);

    const listed = await api.call<ReadonlyArray<Record<string, unknown>>>(
      "GET",
      `/api/projects/${account.projectId}/integrations/${integrationId}/connections`,
      { token: account.token },
    );
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect((listed.body[0] as { readonly metadata: { readonly label: string } }).metadata.label).toBe("npm user @alex");
    // The credential is sealed and has no representation in the API at all.
    expect(JSON.stringify(listed.body)).not.toContain("npm_secret_token_value");
    expect(Object.keys(listed.body[0] as object)).not.toContain("payload");
  });

  it("refuses an integration pointing at an unregistered system type", async () => {
    const account = await register("alex");
    const authorization = await stepUp(account, statements.createIntegration({
      project: await projectNickname(account),
      name: "our-npm",
      implementingPackage: "@jive-sh/npm-impl@1",
    }));
    const created = await api.call("POST", `/api/projects/${account.projectId}/integrations`, {
      token: account.token,
      body: {
        name: "our-npm",
        typeName: "package-registry",
        implementingPackageName: "@jive-sh/npm-impl",
        implementingPackageTag: "1",
        stepUp: authorization,
      },
    });
    expect(created.status).toBe(404);
  });
});

describe("minted sessions", () => {
  it("gives an agent its grants and none of its issuer's authority", async () => {
    const account = await withSystemType("alex", "package-registry");
    const integrationId = await createIntegration(account, "our-npm", "package-registry");

    const authorization = await stepUp(account, statements.mintSession({
      project: await projectNickname(account),
      actor: "agent:release-bot",
      grants: 1,
    }));
    const minted = await api.call<{ readonly token: string; readonly session: { readonly sessionId: string } }>(
      "POST",
      `/api/projects/${account.projectId}/sessions`,
      {
        token: account.token,
        body: {
          actorKind: "agent",
          actorId: "release-bot",
          expiresInSeconds: 3600,
          grants: [{ integrationId, operation: "publish" }],
          stepUp: authorization,
        },
      },
    );
    expect(minted.status).toBe(200);

    const agent = minted.body.token;
    expect((await api.call("GET", `/api/projects/${account.projectId}/integrations`, { token: agent })).status).toBe(200);
    // The agent's session was minted by an owner, but it is not one: it holds grants, not authority.
    expect((await api.call("POST", `/api/projects/${account.projectId}/members`, {
      token: agent,
      body: { username: account.username, role: "member" },
    })).status).toBe(403);

    const revoked = await api.call("DELETE", `/api/projects/${account.projectId}/sessions/${minted.body.session.sessionId}`, {
      token: account.token,
    });
    expect(revoked.status).toBe(204);
    expect((await api.call("GET", `/api/projects/${account.projectId}/integrations`, { token: agent })).status).toBe(401);
  });

  it("refuses a grant on an integration outside the project", async () => {
    const alex = await withSystemType("alex", "package-registry");
    const integrationId = await createIntegration(alex, "our-npm", "package-registry");
    const sam = await register("sam");

    const authorization = await stepUp(sam, statements.mintSession({
      project: await projectNickname(sam),
      actor: "agent:thief",
      grants: 1,
    }));
    const minted = await api.call("POST", `/api/projects/${sam.projectId}/sessions`, {
      token: sam.token,
      body: {
        actorKind: "agent",
        actorId: "thief",
        expiresInSeconds: 3600,
        grants: [{ integrationId, operation: "publish" }],
        stepUp: authorization,
      },
    });
    expect(minted.status).toBe(400);
  });

  it("refuses to mint an account session", async () => {
    const account = await register("alex");
    const authorization = await stepUp(account, statements.mintSession({
      project: await projectNickname(account),
      actor: "account:someone-else",
      grants: 0,
    }));
    const minted = await api.call("POST", `/api/projects/${account.projectId}/sessions`, {
      token: account.token,
      body: {
        actorKind: "account",
        actorId: "someone-else",
        expiresInSeconds: 3600,
        grants: [],
        stepUp: authorization,
      },
    });
    expect(minted.status).toBe(400);
  });
});
