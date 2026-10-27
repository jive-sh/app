import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { challengeOf, makeTestApi, type TestApi } from "../testing/harness";

/**
 * Signing in a program on a person's machine (the Jive daemon) over the real router, modules and database:
 * the program opens a request, the person's passkey ceremony approves it on the login page, and the program
 * claims a session of its own, once. The WebAuthn module is the harness's fake; what is under test is who can
 * open, approve and claim, and that a claim succeeds exactly once.
 */

let api: TestApi;

beforeEach(() => {
  api = makeTestApi();
});

afterEach(async () => {
  await api.dispose();
});

interface Opened {
  readonly requestId: string;
  readonly claimSecret: string;
  readonly confirmationCode: string;
  readonly loginUrl: string;
}

interface Person {
  readonly token: string;
  readonly accountId: string;
  readonly projectId: string;
  readonly credentialId: string;
}

const open = async (): Promise<Opened> => {
  const opened = await api.call<Opened>("POST", "/api/auth/sign-in-requests");
  expect(opened.status).toBe(200);
  return opened.body;
};

const claim = (request: Opened, claimSecret = request.claimSecret) =>
  api.call<{ readonly status: string; readonly session?: { readonly token: string; readonly session: Record<string, unknown> } }>(
    "POST", `/api/auth/sign-in-requests/${request.requestId}/claim`, { body: { claimSecret } },
  );

const register = async (who: string, signInRequestId?: string): Promise<Person> => {
  const options = await api.call("POST", "/api/auth/registration/options");
  const credentialId = `test-${who}-1`;
  const registered = await api.call<{
    readonly account: { readonly accountId: string };
    readonly project: { readonly projectId: string };
    readonly session: { readonly token: string };
  }>("POST", "/api/auth/registration", {
    body: { challenge: challengeOf(options.body), response: { id: credentialId }, ...(signInRequestId === undefined ? {} : { signInRequestId }) },
  });
  expect(registered.status).toBe(200);
  return {
    token: registered.body.session.token,
    accountId: registered.body.account.accountId,
    projectId: registered.body.project.projectId,
    credentialId,
  };
};

const signIn = async (person: Person, extra: Record<string, unknown>) => {
  const options = await api.call("POST", "/api/auth/session/options");
  return api.call<{ readonly token: string }>("POST", "/api/auth/session", {
    body: { challenge: challengeOf(options.body), response: { id: person.credentialId }, ...extra },
  });
};

describe("a program signed in by a person's passkey", () => {
  it("gets its own session for the person's project, only after the person signs in with the request", async () => {
    const alex = await register("alex");
    const request = await open();
    expect(request.loginUrl).toBe(`http://localhost:5173/login?request=${request.requestId}`);
    expect(request.confirmationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);

    // The login page shows the same code the program shows, so the person can tell the request is theirs.
    const shown = await api.call<{ readonly confirmationCode: string; readonly status: string }>(
      "GET", `/api/auth/sign-in-requests/${request.requestId}`,
    );
    expect(shown.body).toMatchObject({ confirmationCode: request.confirmationCode, status: "pending" });
    expect((await claim(request)).body).toEqual({ status: "pending" });

    const browser = await signIn(alex, { signInRequestId: request.requestId });
    expect(browser.status).toBe(200);

    const claimed = await claim(request);
    expect(claimed.status).toBe(200);
    expect(claimed.body.status).toBe("approved");
    const programToken = claimed.body.session!.token;
    expect(programToken === browser.body.token || programToken === alex.token).toBe(false);
    expect(claimed.body.session!.session).toMatchObject({ projectId: alex.projectId, actorKind: "account", actorId: alex.accountId });

    const whoami = await api.call<{ readonly account: { readonly accountId: string } }>("GET", "/api/account", { token: programToken });
    expect(whoami.body.account.accountId).toBe(alex.accountId);
  });

  it("is approved by creating an account too", async () => {
    const request = await open();
    const sam = await register("sam", request.requestId);
    const claimed = await claim(request);
    expect(claimed.body.session?.session).toMatchObject({ projectId: sam.projectId, actorId: sam.accountId });
  });

  it("can be claimed once, and of two claims at the same moment exactly one wins", async () => {
    const alex = await register("alex");
    const request = await open();
    await signIn(alex, { signInRequestId: request.requestId });

    const results = await Promise.all([claim(request), claim(request)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 404]);
    expect((await claim(request)).status).toBe(404);
    expect((await api.call("GET", `/api/auth/sign-in-requests/${request.requestId}`)).status).toBe(404);
  });

  it("refuses a claim without the program's secret, and the program can still claim afterwards", async () => {
    const alex = await register("alex");
    const request = await open();
    await signIn(alex, { signInRequestId: request.requestId });

    expect((await claim(request, "jive_claim_guessed")).status).toBe(404);
    expect((await claim(request)).body.status).toBe("approved");
  });

  it("is approved by one sign-in only; a second fails before its passkey prompt is spent", async () => {
    const alex = await register("alex");
    const sam = await register("sam");
    const request = await open();
    expect((await signIn(alex, { signInRequestId: request.requestId })).status).toBe(200);
    expect((await signIn(sam, { signInRequestId: request.requestId })).status).toBe(404);
    expect((await claim(request)).body.session?.session).toMatchObject({ actorId: alex.accountId });
  });

  it("refuses a sign-in naming a request that doesn't exist", async () => {
    const alex = await register("alex");
    const response = await signIn(alex, { signInRequestId: crypto.randomUUID() });
    expect(response.status).toBe(404);
  });

  it("gives no session when the approver has left the project by claim time", async () => {
    const alex = await register("alex");
    const sam = await register("sam");
    const whoSam = await api.call<{ readonly account: { readonly username: string } }>("GET", "/api/account", { token: sam.token });
    const added = await api.call("POST", `/api/projects/${alex.projectId}/members`, {
      token: alex.token,
      body: { username: whoSam.body.account.username, role: "member" },
    });
    expect(added.status).toBe(200);

    const request = await open();
    expect((await signIn(sam, { signInRequestId: request.requestId, projectId: alex.projectId })).status).toBe(200);
    const removed = await api.call("DELETE", `/api/projects/${alex.projectId}/members/${sam.accountId}`, { token: alex.token });
    expect(removed.status).toBe(204);

    expect((await claim(request)).status).toBe(404);
  });
});
