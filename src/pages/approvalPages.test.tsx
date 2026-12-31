import { afterAll, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { Option, Struct } from "effect";
import { holds } from "../appUpdate/holds";
import { ConvexNetworkError } from "../convex/errors";
import { ConvexError } from "../convex/functions";
import { Answer } from "../convex/liveServer";
import { deriveOrgSessionToken } from "../convex/orgSessionToken";
import { openApp, platform, resetApp, returnToApp, servers, TOKEN, type DrawnApp } from "../testDoubles/drawnApp";
import { files, keystore, passkeyPrompts } from "../testDoubles/phone";
import { unanswered, unreachable } from "../testDoubles/walk";

/** The Approvals list and the page of one request, on the website unless a test says otherwise. */

const NOW = Date.UTC(2026, 11, 31, 15, 16, 30);
const MINUTE = 60_000;
const APPROVED_AT = NOW + 20_000;

const organization = (name: string) => ({
  name,
  codeRepositories: [],
  convexServer: { hosting: "managed", url: `https://${name}.convex.cloud` },
  awaitingFirstDeploy: false,
});
const MEMBERS = {
  role: "owner",
  users: [
    { accountId: "a1", username: "amber-river-stone", role: "owner", you: true },
    { accountId: "a2", username: "robin-example", role: "member", you: false },
  ],
};
const DEVICE = { deviceId: "d1", kind: "computer", name: "studio-laptop", activeNow: true, thisDevice: true, signedIn: true, sessionAdmin: false };

const CHALLENGE = "c2lnbi1leGFjdGx5LXRoaXM";
/** What the server sends of any request, much of which the page has no use for. */
const REQUEST = {
  challengeId: "tfa_1",
  challengeNonce: "nonce",
  webAuthnChallenge: CHALLENGE,
  argsHash: "hash",
  provider: "git-host",
  resourceType: "repository",
  module: "repositories",
  connectorMount: "github",
  instance: "northwind/storefront",
  permission: "write-source",
  functionName: "mergePullRequest",
  resourceTypeLabel: "GitHub repository",
  description: "Confirm changes to core repositories",
  status: "pending",
  createdAt: NOW - 2 * MINUTE,
  expiresAt: NOW + 8 * MINUTE + 15_000,
  serverNow: NOW,
};
const AGENT_REQUEST = {
  ...REQUEST,
  actor: "agent",
  requestedBy: "workflow:nightly-release",
  workflow: "nightly-release",
  step: "publish",
  run: "run-1",
  actionLabel: "Write source code",
  targetLabel: "northwind/storefront",
  changeSummary: "Merge pull request 118 into main",
};
const PERSON_REQUEST = {
  ...REQUEST,
  actor: "human",
  requestedBy: "account:a2",
  deviceId: "d9",
  deviceName: "robin-phone",
  actionLabel: "Administer repository",
  targetLabel: "northwind/handbook",
  changeSummary: "Make the repository public",
};
/** The same from a server before 0.107.0, which gives only the device's id. */
const WITHOUT_DEVICE_NAME = Struct.omit(PERSON_REQUEST, ["deviceName"]);
/** An agent's from a server before 0.101.1, which says nothing of its own time. */
const { serverNow: _, ...WITHOUT_TIME } = AGENT_REQUEST;
const APPROVED = { ...AGENT_REQUEST, status: "approved", decidedBy: "a1", decidedAt: APPROVED_AT };
const DENIED = { ...AGENT_REQUEST, status: "denied", decidedBy: "a1", decidedAt: APPROVED_AT };

const RESPONSE = { clientDataJSON: "Y2xpZW50LWRhdGE", authenticatorData: "YXV0aC1kYXRh", signature: "c2lnbmF0dXJl", userHandle: "dXNlcg" };
const PASSKEY_ANSWER = { id: "credential", rawId: "credential", type: "public-key", clientExtensionResults: {}, response: RESPONSE };
const prompts: Array<unknown> = [];

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  prompts.length = 0;
  passkeyPrompts.use = async (options) => {
    prompts.push(options);
    return Option.some(PASSKEY_ANSWER);
  };
  servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: [DEVICE] });
  servers.answer("organizations:list", [organization("northwind")]);
  servers.answer("organizationMemberships:list", MEMBERS);
  servers.reply("twoFactor:approve", async () => APPROVED);
  servers.reply("twoFactor:deny", async () => DENIED);
});
afterAll(() => {
  setSystemTime();
});

const found = (challenge: object) => ({ status: "found", challenge });
/** The organization's server has this one request. */
const ask = (request: object) => {
  servers.answer("twoFactor:listPending", [request]);
  servers.answer("twoFactor:getChallenge", found(request));
};
const openList = async (tab = "Approvals 1", OS = "web") => {
  const app = await openApp();
  platform.OS = OS;
  await app.press(tab);
  return app;
};
/** The one-time calls about a request, without those that only count what waits. */
const sentCalls = () => servers.sent.filter(({ name }) => name !== "twoFactor:listPending");
/** How often the servers were asked once what waits. */
const timesCounted = () => servers.sent.length - sentCalls().length;
/** How many lists of what waits were ever followed. */
const listsFollowed = () => servers.asked.filter(({ name }) => name === "twoFactor:listPending").length;
const openRequest = async (request: typeof AGENT_REQUEST | typeof PERSON_REQUEST | typeof WITHOUT_DEVICE_NAME = AGENT_REQUEST, OS = "web") => {
  ask(request);
  const app = await openList("Approvals 1", OS);
  await app.press(`Review ${request.actionLabel} on ${request.targetLabel}`);
  return app;
};
const expectShown = (app: DrawnApp, texts: ReadonlyArray<string>) => {
  for (const text of texts) expect(app.texts()).toContain(text);
};
const expectNotShown = (app: DrawnApp, texts: ReadonlyArray<string>) => {
  for (const text of texts) expect(app.texts()).not.toContain(text);
};
const ANSWERS = ["Approve", "Try again", "Deny"];
const REQUEST_TEXTS = ["Agent", "nightly-release", "Write source code", "GitHub repository", "northwind/storefront", "Merge pull request 118 into main"];
const COULDNT_REACH = "Couldn’t approve this request. Couldn’t reach this organization’s server. Check your internet connection and try again.";
const OUTDATED =
  "Couldn’t read this organization’s requests. This organization’s server is too old for approvals. Ask an organization owner to update it to version 0.101.1 or newer.";
const refusingWith = (tag: string, message: string) => async () => {
  throw new ConvexError({ tag, message });
};

describe("the Approvals list", () => {
  test("shows one waiting request, its count beside Account and Approvals, and no way to approve it unread", async () => {
    ask(AGENT_REQUEST);
    const app = await openList();
    expect(app.pressable()).toContain("Account 1");
    expect(app.pressable()).toContain("Approvals 1");
    expectShown(app, ["Write source code", "Agent", "northwind/storefront", "nightly-release · in northwind · 8 minutes left"]);
    expectNotShown(app, [...ANSWERS, "Nothing waiting for you"]);
    await app.close();
  });

  test("says that nothing waits once every organization has answered, with no count", async () => {
    servers.answer("organizations:list", [
      organization("northwind"),
      organization("contoso"),
      { ...organization("new"), awaitingFirstDeploy: true },
      { name: "bare", codeRepositories: [] },
    ]);
    servers.answer("twoFactor:listPending", []);
    const app = await openList("Approvals");
    expectShown(app, ["Nothing waiting for you"]);
    expect(app.pressable()).toContain("Account");
    await app.close();
  });

  test.each([
    {
      name: "can’t be reached",
      answer: Answer.Unavailable({ error: new ConvexNetworkError({ server: "organization:contoso", cause: "offline" }) }),
      says: "Couldn’t read this organization’s requests. Couldn’t reach this organization’s server. Check your internet connection and try again.",
    },
    {
      name: "is from before approvals",
      answer: Answer.Failed({ error: new Error("Could not find public function for 'twoFactor:listPending'.") }),
      says: OUTDATED,
    },
    {
      name: "answers without its time, as before 0.101.1",
      answer: Answer.Answered({ data: [WITHOUT_TIME] }),
      says: OUTDATED,
    },
  ])("names an organization whose server $name, beside the others' requests", async ({ answer, says }) => {
    servers.answer("organizations:list", [organization("contoso"), organization("northwind")]);
    ask(AGENT_REQUEST);
    servers.answerFrom({ server: "organization:contoso", name: "twoFactor:listPending", answer });
    const app = await openList();
    expectShown(app, ["contoso", says, "nightly-release · in northwind · 8 minutes left"]);
    servers.answer("twoFactor:listPending", []);
    await app.settle();
    expectShown(app, ["contoso", says]);
    expectNotShown(app, ["Nothing waiting for you"]);
    await app.close();
  });

  test("names an organization that hasn't answered yet, and never says that nothing waits meanwhile", async () => {
    servers.answer("organizations:list", [organization("contoso"), organization("northwind")]);
    servers.answerFrom({ server: "organization:northwind", name: "twoFactor:listPending", answer: Answer.Answered({ data: [] }) });
    const app = await openList("Approvals");
    expectShown(app, ["Waiting for an answer from contoso"]);
    expectNotShown(app, ["Nothing waiting for you"]);
    servers.answer("twoFactor:listPending", []);
    await app.settle();
    expectShown(app, ["Nothing waiting for you"]);
    await app.close();
  });

  test.each([
    { name: "ahead", clock: NOW + 30 * MINUTE },
    { name: "behind", clock: NOW - 30 * MINUTE },
  ])("counts the time by the server's clock on a phone half an hour $name", async ({ clock }) => {
    setSystemTime(clock);
    ask(AGENT_REQUEST);
    const app = await openList();
    expectShown(app, ["nightly-release · in northwind · 8 minutes left"]);
    servers.answer("twoFactor:listPending", [{ ...AGENT_REQUEST, expiresAt: NOW + 40 }]);
    await app.settle();
    expectShown(app, ["nightly-release · in northwind · less than a minute left"]);
    setSystemTime(clock + 40);
    for (let turn = 0; turn < 4; turn++) await app.settle();
    expectShown(app, ["Nothing waiting for you"]);
    await app.close();
  });

  test("times each answer once, whatever another organization answers later", async () => {
    servers.answer("organizations:list", [organization("contoso"), organization("northwind")]);
    ask({ ...AGENT_REQUEST, expiresAt: NOW + MINUTE + 30_000 });
    servers.answerFrom({ server: "organization:contoso", name: "twoFactor:listPending", answer: Answer.Answered({ data: [] }) });
    const app = await openList();
    expectShown(app, ["nightly-release · in northwind · 1 minute left"]);
    setSystemTime(NOW + MINUTE);
    const answer = Answer.Answered({ data: [{ ...PERSON_REQUEST, serverNow: NOW + MINUTE }] });
    servers.answerFrom({ server: "organization:contoso", name: "twoFactor:listPending", answer });
    await app.settle();
    expectShown(app, ["nightly-release · in northwind · less than a minute left", "robin-example · in contoso · 7 minutes left"]);
    await app.close();
  });

  test("drops a request the moment it expires, without the server saying anything", async () => {
    ask({ ...AGENT_REQUEST, expiresAt: NOW + 40 });
    const app = await openList();
    expectShown(app, ["nightly-release · in northwind · less than a minute left"]);
    setSystemTime(NOW + 40);
    for (let turn = 0; turn < 4; turn++) await app.settle();
    expectShown(app, ["Nothing waiting for you"]);
    expect(app.pressable()).toContain("Approvals");
    await app.close();
  });
});

describe("the count beside the tabs", () => {
  const twoOrganizations = () => servers.answer("organizations:list", [organization("contoso"), organization("northwind")]);
  const ONLY_NORTHWIND = { server: "organization:contoso", name: "twoFactor:listPending", answer: Answer.Answered({ data: [] }) };

  test("is asked for once and follows no server while the list isn't open", async () => {
    twoOrganizations();
    ask(AGENT_REQUEST);
    servers.answerFrom(ONLY_NORTHWIND);
    const app = await openApp();
    expect(app.pressable()).toContain("Account 1");
    await app.press("Keychain");
    await app.press("Community");
    await app.press("Account 1");
    expect(timesCounted()).toBe(2);
    expect(listsFollowed()).toBe(0);
    await app.close();
  });

  test("is asked for again when the app comes to the front, at most once a minute", async () => {
    servers.answer("twoFactor:listPending", []);
    const app = await openApp();
    expect(app.pressable()).toContain("Account");
    ask(AGENT_REQUEST);
    await returnToApp();
    await app.settle();
    expect(timesCounted()).toBe(1);
    setSystemTime(NOW + MINUTE);
    await returnToApp();
    await app.settle();
    expect(timesCounted()).toBe(2);
    expect(app.pressable()).toContain("Account 1");
    await app.close();
  });

  test("is asked for when Account is opened, and not when another section is", async () => {
    servers.answer("twoFactor:listPending", []);
    const app = await openApp();
    setSystemTime(NOW + MINUTE);
    await app.press("Community");
    expect(timesCounted()).toBe(1);
    ask(AGENT_REQUEST);
    await app.press("Account");
    expect(timesCounted()).toBe(2);
    expect(app.pressable()).toContain("Account 1");
    await app.close();
  });

  test("follows the list while that is open, and keeps what it said afterwards", async () => {
    servers.answer("twoFactor:listPending", []);
    const app = await openList("Approvals", "android");
    servers.answer("twoFactor:listPending", [AGENT_REQUEST]);
    await app.settle();
    expect(app.pressable()).toContain("Approvals 1");
    await app.press("Keychain");
    expect(app.pressable()).toContain("Approvals 1");
    expect(timesCounted()).toBe(1);
    await app.close();
  });

  test("keeps an organization's requests when its server can't be asked again", async () => {
    ask(AGENT_REQUEST);
    const app = await openApp();
    servers.fail("twoFactor:listPending", new TypeError("Network request failed"));
    setSystemTime(NOW + MINUTE);
    await returnToApp();
    await app.settle();
    expect(timesCounted()).toBe(2);
    expect(app.pressable()).toContain("Account 1");
    await app.close();
  });
});

describe("one request", () => {
  test("from an agent shows what the server said of it, and asks for nothing by itself", async () => {
    const app = await openRequest();
    expectShown(app, [
      "Approve Action?",
      "northwind",
      ...REQUEST_TEXTS,
      "publish",
      "Confirm changes to core repositories",
      "Dec 31, 3:14 PM",
      "Dec 31, 3:24 PM",
      "8 minutes left",
      "Approve",
      "Deny",
    ]);
    expect(prompts).toEqual([]);
    expect(sentCalls()).toEqual([]);
    await app.close();
  });

  test("from a person names them and their device, which has the step's place", async () => {
    const app = await openRequest(PERSON_REQUEST);
    expectShown(app, ["Person", "robin-example", "device", "robin-phone", "Administer repository", "northwind/handbook", "Make the repository public"]);
    expectNotShown(app, ["You", "step", "a2", "account:a2", "d9"]);
    await app.close();
  });

  test("from a person, by a server that doesn't name their device, says that it is unknown", async () => {
    const app = await openRequest(WITHOUT_DEVICE_NAME);
    expectShown(app, ["device", "unknown"]);
    expectNotShown(app, ["d9"]);
    await app.close();
  });

  test("of this account's own says so, and names the device as this account does", async () => {
    const app = await openRequest({ ...PERSON_REQUEST, requestedBy: "account:a1", deviceId: "d1", deviceName: "an-older-name" });
    expectShown(app, ["amber-river-stone", "You", "studio-laptop"]);
    expectNotShown(app, ["an-older-name"]);
    await app.close();
  });

  test("goes back to the list without being answered", async () => {
    const app = await openRequest();
    await app.press("Back to Approvals");
    expectShown(app, ["nightly-release · in northwind · 8 minutes left"]);
    expect(sentCalls()).toEqual([]);
    await app.close();
  });

  test("that the server doesn't have for this account can't be answered", async () => {
    ask(AGENT_REQUEST);
    servers.answer("twoFactor:getChallenge", { status: "missing" });
    const app = await openList();
    await app.press("Review Write source code on northwind/storefront");
    expectShown(app, [
      "Couldn’t load this request. It no longer exists, or your account isn’t allowed to decide it. Go back to Approvals to see what is waiting.",
    ]);
    expectNotShown(app, ANSWERS);
    await app.close();
  });
});

describe("approving", () => {
  const APPROVAL = {
    challengeId: "tfa_1",
    verification: { method: "passkey", assertion: { id: "credential", rawId: "credential", type: "public-key", response: RESPONSE } },
    sessionToken: deriveOrgSessionToken(TOKEN, "northwind"),
  };

  test.each([
    { place: "on the website", OS: "web" },
    { place: "in the Android app", OS: "android" },
  ])("$place reads the request afresh, has the passkey sign the server's challenge unchanged, and shows what the server made of it", async ({ OS }) => {
    const app = await openRequest(AGENT_REQUEST, OS);
    await app.press("Approve");
    expect(sentCalls().map(({ name }) => name)).toEqual(["twoFactor:getChallenge", "twoFactor:approve"]);
    expect(prompts).toEqual([{ challenge: CHALLENGE, rpId: "jive.sh", userVerification: "required" }]);
    expect(servers.callsOf("twoFactor:approve")).toEqual([APPROVAL]);
    expectShown(app, ["Action Approved", "✓ Approved", "You · Dec 31, 3:16 PM", "Not yet", ...REQUEST_TEXTS]);
    expectShown(app, ["Works once, until 3:24 PM.", "Back to Approvals"]);
    expectNotShown(app, ["Approve Action?", ...ANSWERS]);

    servers.answer("twoFactor:getChallenge", found({ ...APPROVED, status: "consumed", consumedAt: NOW + 2 * MINUTE }));
    await app.settle();
    expectShown(app, ["Action Approved", "Dec 31, 3:18 PM", "This approval was used, and can’t be used again."]);
    await app.close();
  });

  test("isn't taken for a change that the server's time moved on since the request was read", async () => {
    const app = await openRequest();
    setSystemTime(NOW + 5_000);
    servers.reply("twoFactor:getChallenge", async () => found({ ...AGENT_REQUEST, serverNow: NOW + 4_900 }));
    await app.press("Approve");
    expect(servers.callsOf("twoFactor:approve")).toHaveLength(1);
    expectShown(app, ["Action Approved"]);
    await app.close();
  });

  test("isn't shown as done before the server confirms it", async () => {
    const answer = Promise.withResolvers<unknown>();
    servers.reply("twoFactor:approve", () => answer.promise);
    const app = await openRequest();
    await app.press("Approve");
    expect(servers.callsOf("twoFactor:approve")).toHaveLength(1);
    expectShown(app, ["Approve Action?"]);
    expectNotShown(app, ["Action Approved", "✓ Approved", ...ANSWERS]);
    answer.resolve(APPROVED);
    await app.settle();
    expectShown(app, ["Action Approved"]);
    await app.close();
  });

  test("that fails says what failed, and Try again asks for the passkey anew", async () => {
    servers.reply("twoFactor:approve", unreachable);
    const app = await openRequest();
    await app.press("Approve");
    expectShown(app, ["Approve Action?", "⚠ Not approved", COULDNT_REACH, "Try again", "Deny", ...REQUEST_TEXTS]);
    servers.reply("twoFactor:approve", async () => APPROVED);
    await app.press("Try again");
    expect(prompts).toHaveLength(2);
    expectShown(app, ["Action Approved"]);
    expectNotShown(app, ["⚠ Not approved", COULDNT_REACH]);
    await app.close();
  });

  test("that the server refuses says why in plain words, and can be tried again", async () => {
    servers.reply(
      "twoFactor:approve",
      refusingWith("TwoFactorVerificationFailed", "The supplied passkey credential is not registered to the approving account."),
    );
    const app = await openRequest();
    await app.press("Approve");
    expectShown(app, [
      "⚠ Not approved",
      "Couldn’t approve this request. This organization’s server doesn’t know that passkey as yours. Try again with another of your account’s passkeys.",
      "Try again",
    ]);
    await app.close();
  });

  test("that isn't answered in time isn't called failed, and trying again shows what became of it", async () => {
    servers.reply("twoFactor:approve", unanswered("twoFactor:approve"));
    const app = await openRequest();
    await app.press("Approve");
    expectShown(app, ["⚠ Not confirmed", "Try again"]);
    expect(app.texts().some((text) => text.endsWith("It may still have gone through. Try again: if it did, this page will say so."))).toBe(true);
    servers.reply("twoFactor:getChallenge", async () => found(APPROVED));
    await app.press("Try again");
    expect(prompts).toHaveLength(1);
    expect(servers.callsOf("twoFactor:approve")).toHaveLength(1);
    expectShown(app, ["Action Approved"]);
    await app.close();
  });

  test("with the server out of reach fails before any passkey is asked for", async () => {
    const app = await openRequest();
    servers.reply("twoFactor:getChallenge", unreachable);
    await app.press("Approve");
    expect(prompts).toEqual([]);
    expectShown(app, [COULDNT_REACH, "Try again"]);
    await app.close();
  });

  test.each([
    { place: "on the website", OS: "web", closed: Object.assign(new Error("The operation was not allowed."), { name: "NotAllowedError" }) },
    { place: "in the Android app", OS: "android", closed: new Error("UserCancelled") },
  ])("with the prompt closed $place leaves the request as it was, with no error", async ({ OS, closed }) => {
    passkeyPrompts.use = async () => {
      throw closed;
    };
    const app = await openRequest(AGENT_REQUEST, OS);
    const before = app.page();
    await app.press("Approve");
    expect(app.page()).toBe(before);
    expect(servers.callsOf("twoFactor:approve")).toEqual([]);
    await app.close();
  });

  test("a request that changed meanwhile shows the change and approves nothing until it is read", async () => {
    const changed = { ...AGENT_REQUEST, changeSummary: "Merge pull request 119 into main", webAuthnChallenge: "c29tZXRoaW5nLWVsc2U" };
    const app = await openRequest();
    servers.reply("twoFactor:getChallenge", async () => found(changed));
    await app.press("Approve");
    expect(prompts).toEqual([]);
    expect(servers.callsOf("twoFactor:approve")).toEqual([]);
    expectShown(app, [
      "⚠ Not approved",
      "This request changed while you had it open, so it wasn’t approved. Read it again before you approve or deny it.",
      "Merge pull request 119 into main",
    ]);
    expectNotShown(app, ["Merge pull request 118 into main"]);
    await app.press("Approve");
    expect(prompts).toEqual([{ challenge: "c29tZXRoaW5nLWVsc2U", rpId: "jive.sh", userVerification: "required" }]);
    await app.close();
  });

  test.each([
    { name: "denied", fresh: { ...DENIED, decidedBy: "a2" }, shown: ["Action Denied", "✕ Denied", "robin-example · Dec 31, 3:16 PM"] },
    { name: "approved", fresh: { ...APPROVED, decidedBy: "a2" }, shown: ["Action Approved", "robin-example · Dec 31, 3:16 PM"] },
    { name: "expired", fresh: { ...AGENT_REQUEST, status: "expired" }, shown: ["Action Request Expired", "– Expired"] },
  ])("a request that was $name meanwhile shows that, and asks for no passkey", async ({ fresh, shown }) => {
    const app = await openRequest();
    servers.reply("twoFactor:getChallenge", async () => found(fresh));
    await app.press("Approve");
    expect(prompts).toEqual([]);
    expect(servers.callsOf("twoFactor:approve")).toEqual([]);
    expectShown(app, shown);
    expectNotShown(app, ANSWERS);
    await app.close();
  });

  test("with a double tap opens one prompt and approves once", async () => {
    const app = await openRequest();
    await app.pressTwice("Approve");
    expect(prompts).toHaveLength(1);
    expect(servers.callsOf("twoFactor:approve")).toHaveLength(1);
    await app.close();
  });

  test("holds off an update while the request waits and Android's prompt is open over the app, until it is approved", async () => {
    const prompt = Promise.withResolvers<Option.Option<object>>();
    passkeyPrompts.use = () => prompt.promise;
    const app = await openRequest(AGENT_REQUEST, "android");
    expect(holds.getHolding()).toEqual(["approval"]);
    await app.press("Approve");
    expect(holds.getHolding()).toEqual(["passkey", "approval"]);
    // The prompt closes as the person answers it, a moment before its answer arrives.
    await returnToApp();
    await app.settle();
    expect(holds.getHolding()).toEqual(["passkey", "approval"]);
    prompt.resolve(Option.some(PASSKEY_ANSWER));
    await app.settle();
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });

  test("tells only the request's own organization, and keeps and logs nothing it signed or sent", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => spyOn(console, level));
    servers.answer("organizations:list", [organization("contoso"), organization("northwind")]);
    servers.answerFrom({ server: "organization:contoso", name: "twoFactor:listPending", answer: Answer.Answered({ data: [] }) });
    const app = await openRequest();
    await app.press("Approve");
    const token = deriveOrgSessionToken(TOKEN, "northwind");
    expect(sentCalls().map(({ url }) => url)).toEqual(["https://northwind.convex.cloud", "https://northwind.convex.cloud"]);
    for (const { url, args } of servers.sent) {
      const [name = ""] = url.replace("https://", "").split(".");
      expect(args["sessionToken"]).toBe(deriveOrgSessionToken(TOKEN, name));
    }
    const kept = JSON.stringify([[...keystore], [...files], logs.flatMap(({ mock }) => mock.calls.map((call) => call.map(String)))]);
    for (const secret of [token, CHALLENGE, "tfa_1", ...Object.values(RESPONSE)]) expect(kept).not.toContain(secret);
    for (const log of logs) log.mockRestore();
    await app.close();
  });
});

describe("denying", () => {
  test.each([
    { place: "on the website", OS: "web" },
    { place: "in the Android app", OS: "android" },
  ])("$place takes no passkey, and shows what the server made of it", async ({ OS }) => {
    const app = await openRequest(AGENT_REQUEST, OS);
    await app.press("Deny");
    expect(prompts).toEqual([]);
    expect(servers.callsOf("twoFactor:deny")).toEqual([{ challengeId: "tfa_1", sessionToken: deriveOrgSessionToken(TOKEN, "northwind") }]);
    expectShown(app, ["Action Denied", "✕ Denied", "You · Dec 31, 3:16 PM", ...REQUEST_TEXTS, "This request can’t be used.", "Back to Approvals"]);
    expectNotShown(app, ANSWERS);
    await app.close();
  });

  test("with a double tap denies once", async () => {
    const app = await openRequest();
    await app.pressTwice("Deny");
    expect(servers.callsOf("twoFactor:deny")).toHaveLength(1);
    await app.close();
  });

  test("again after no answer shows that it was denied, and denies nothing twice", async () => {
    servers.reply("twoFactor:deny", unanswered("twoFactor:deny"));
    const app = await openRequest();
    await app.press("Deny");
    expectShown(app, ["⚠ Not confirmed", "Approve", "Deny"]);
    servers.reply("twoFactor:getChallenge", async () => found(DENIED));
    await app.press("Deny");
    expect(servers.callsOf("twoFactor:deny")).toHaveLength(1);
    expectShown(app, ["Action Denied", "You · Dec 31, 3:16 PM"]);
    await app.close();
  });

  test("that fails says so and leaves both answers", async () => {
    servers.reply("twoFactor:deny", unreachable);
    const app = await openRequest();
    await app.press("Deny");
    expectShown(app, [
      "⚠ Not denied",
      "Couldn’t deny this request. Couldn’t reach this organization’s server. Check your internet connection and try again.",
      "Approve",
      "Deny",
    ]);
    await app.close();
  });
});

describe("a request that ends", () => {
  test("while it is open loses its buttons and says that it expired", async () => {
    const app = await openRequest({ ...AGENT_REQUEST, expiresAt: NOW + 40 });
    expectShown(app, ["Approve", "less than a minute left"]);
    setSystemTime(NOW + 40);
    for (let turn = 0; turn < 4; turn++) await app.settle();
    expectShown(app, [
      "Action Request Expired",
      "– Expired",
      "Dec 31, 3:16 PM",
      ...REQUEST_TEXTS,
      "Nobody answered in time. The agent has to ask again.",
      "Back to Approvals",
    ]);
    expectNotShown(app, ["Approve Action?", ...ANSWERS]);
    await app.close();
  });

  test("approved but never used says that it wasn't", async () => {
    ask(AGENT_REQUEST);
    servers.answer("twoFactor:getChallenge", found({ ...APPROVED, expiresAt: NOW - 1 }));
    const app = await openList();
    await app.press("Review Write source code on northwind/storefront");
    expectShown(app, ["Approval Expired", "– Expired before it was used", "No", "Nobody used this approval in time. The agent has to ask again."]);
    await app.close();
  });
});
