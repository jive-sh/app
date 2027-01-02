import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Option } from "effect";
import { CallUnanswered, ConvexNetworkError } from "./convex/errors";
import { formatFailure } from "./problem";
import { files, keystore, notifications, passkeyPrompts, resetPhone } from "./testDoubles/phone";
import { ABSENT } from "./testDoubles/absent";
import { CREATION_OPTIONS, playJiveServer, Reply } from "./testDoubles/test/jiveServer";

/** Signing in, out and approving, through the app's own code, against a phone and a server played here. */

const jive = playJiveServer();
const session = await import("./session");
const { onSessionEnded, rememberSession } = await import("./sessionState");
const { SignInRequestId } = await import("./signInRequestLink/parse");

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";
const ACCOUNT = { username: "amber-river-stone", createdAt: 7, passkeys: [{ credentialId: "one", createdAt: 7 }] };
const ENDED = "The session token opens no live session. Sign in again.";

const stored = () => ({ token: Option.fromUndefinedOr(keystore.get(TOKEN_KEY)), expiresAt: Option.fromUndefinedOr(keystore.get(EXPIRY_KEY)) });
const SIGNED_OUT = { token: Option.none(), expiresAt: Option.none() };
const kept = (token: string, expiresAt = 5) => ({ token: Option.some(token), expiresAt: Option.some(String(expiresAt)) });
const pushedOver = (token: string) => async () => {
  await rememberSession(token, 9);
  return Option.some({ id: "used" });
};
const requestId = SignInRequestId.make("k57abc");
const untrusted = { requestId, maybeTrustedMachineName: Option.none<string>() };
const trustedAs = (name: string) => ({ requestId, maybeTrustedMachineName: Option.some(name) });

beforeEach(async () => {
  resetPhone();
  jive.reset();
});

describe("a call that needs a session", () => {
  const calls = [
    { name: "signing another device out", run: () => session.signOutDevice("d1") },
    { name: "forgetting a device", run: () => session.forgetDevice("d1") },
    { name: "turning Session admin on", run: () => session.turnOnSessionAdmin() },
    { name: "turning Session admin off", run: () => session.turnOffSessionAdmin("d1") },
    { name: "refusing a request", run: () => session.refuseSignInRequest(requestId) },
    { name: "approving a request", run: () => session.approveSignInRequest(untrusted) },
    { name: "opening a phone link", run: () => session.openPhoneLink() },
    { name: "adding a passkey", run: () => session.addPasskey() },
    { name: "adding this phone's passkey", run: () => session.addPasskeyHere() },
    { name: "asking to remove a passkey", run: () => session.askToRemovePasskey("p1") },
    { name: "trusting a device", run: () => session.trustDevice({ deviceId: "d1", nickname: "Laptop" }) },
  ];
  test.each(calls)("$name is refused signed out, and nothing is sent", async ({ run }) => {
    await expect(run()).rejects.toThrow("Sign in");
    expect(jive.calls).toEqual([]);
  });

  test("sends the stored token", async () => {
    await rememberSession("first", 5);
    jive.answer("linkedDevices:signOut", { sessionsEnded: 1 });
    await session.signOutDevice("d1");
    expect(jive.callsOf("linkedDevices:signOut")).toEqual([{ sessionToken: "first", deviceId: "d1" }]);
  });
});

describe("signing out", () => {
  test("ends the session on the server, then forgets it here", async () => {
    await rememberSession("first", 5);
    jive.reply("sessions:signOut", () => {
      expect(stored()).toEqual(kept("first"));
      return Reply.Answers({ value: ABSENT });
    });
    await session.signOut();
    expect(jive.callsOf("sessions:signOut")).toEqual([{ sessionToken: "first" }]);
    expect(stored()).toEqual(SIGNED_OUT);
  });

  test("the server never heard of keeps the session, to be tried again", async () => {
    await rememberSession("first", 5);
    jive.reply("sessions:signOut", () => Reply.Unreachable());
    await expect(session.signOut()).rejects.toBeInstanceOf(ConvexNetworkError);
    expect(stored()).toEqual(kept("first"));
  });

  test("the server did without its answer arriving keeps the session, and trying again signs out", async () => {
    await rememberSession("first", 5);
    jive.reply("sessions:signOut", () => Reply.Unanswered());
    await expect(session.signOut()).rejects.toBeInstanceOf(CallUnanswered);
    expect(stored()).toEqual(kept("first"));
    // The server answers a second sign-out as it does the first.
    jive.answer("sessions:signOut", ABSENT);
    await session.signOut();
    expect(stored()).toEqual(SIGNED_OUT);
  });

  test("signed out already, asks nothing", async () => {
    await session.signOut();
    expect(jive.calls).toEqual([]);
  });
});

describe("signing in", () => {
  beforeEach(() => {
    jive.answer("auth:signInOptions", { options: { challenge: "c1" } });
    jive.answer("auth:signIn", { sessionToken: "opened", expiresAt: 5, username: ACCOUNT.username });
  });

  test("keeps the session, and approves nothing", async () => {
    await session.signIn();
    expect(jive.callsOf("auth:signIn")).toEqual([{ challenge: "c1", response: { id: "used" } }]);
    expect(stored()).toEqual(kept("opened"));
  });

  test("from a request's own link approves that request with the link's secret", async () => {
    await session.signInApproving({ ...untrusted, approvalLinkSecret: "fixture-secret" });
    expect(jive.callsOf("auth:signIn")).toEqual([
      { challenge: "c1", response: { id: "used" }, signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret" },
    ]);
  });

  test("trusts the machine only under a name the person gave", async () => {
    await session.signInApproving({ ...trustedAs("Work laptop"), approvalLinkSecret: "fixture-secret" });
    expect(jive.callsOf("auth:signIn")).toEqual([
      { challenge: "c1", response: { id: "used" }, signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret", trustedMachineName: "Work laptop" },
    ]);
  });

  test("with a closed passkey prompt sends nothing and opens no session", async () => {
    passkeyPrompts.use = async () => Option.none();
    await expect(session.signInApproving({ ...untrusted, approvalLinkSecret: "fixture-secret" })).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(jive.callsOf("auth:signIn")).toEqual([]);
    expect(stored()).toEqual(SIGNED_OUT);
  });

  test("that the server refuses opens no session", async () => {
    jive.reply("auth:signIn", () => Reply.Refuses({ reason: "That passkey is not registered with Jive." }));
    await expect(session.signIn()).rejects.toMatchObject({ data: "That passkey is not registered with Jive." });
    expect(stored()).toEqual(SIGNED_OUT);
  });
});

describe("creating an account", () => {
  beforeEach(() => {
    jive.answer("auth:registrationOptions", { options: CREATION_OPTIONS });
    jive.answer("auth:register", { sessionToken: "opened", expiresAt: 5, username: ACCOUNT.username });
  });

  test("keeps the session its passkey opened", async () => {
    await session.createAccount();
    expect(jive.callsOf("auth:register")).toEqual([{ challenge: "c1", response: { id: "created" } }]);
    expect(stored()).toEqual(kept("opened"));
  });

  test("with a closed passkey prompt creates none", async () => {
    passkeyPrompts.create = async () => Option.none();
    await expect(session.createAccount()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(jive.callsOf("auth:register")).toEqual([]);
    expect(stored()).toEqual(SIGNED_OUT);
  });
});

describe("creating an account whose answer was lost", () => {
  const ALREADY_SENT = "This sign-up was already sent. Sign in with the passkey you just made. If that opens no account, create one again.";
  const first = { challenge: "c1", response: { id: "created1" } };
  const second = { challenge: "c2", response: { id: "created2" } };
  let passkeys = 0;
  /** The challenges the server made an account with. */
  const accounts: Array<unknown> = [];
  const opened = Reply.Answers({ value: { sessionToken: "opened", expiresAt: 5, username: ACCOUNT.username } });
  /** The server makes the account, or refuses a sign-up it already had, and then `reply` arrives in place of its answer. */
  const registerLosing = (reply: Reply) => {
    jive.reply("auth:register", ({ challenge }) => {
      if (accounts.includes(challenge)) return Reply.Refuses({ reason: ALREADY_SENT });
      accounts.push(challenge);
      return reply;
    });
  };
  const failureOf = (call: Promise<void>) =>
    call.then(
      () => Option.none<unknown>(),
      (cause: unknown) => Option.some(cause),
    );

  beforeEach(() => {
    passkeys = 0;
    accounts.length = 0;
    passkeyPrompts.create = async () => Option.some({ id: `created${++passkeys}` });
    jive.reply("auth:registrationOptions", () => Reply.Answers({ value: { options: { ...CREATION_OPTIONS, challenge: `c${passkeys + 1}` } } }));
    jive.answer("auth:signInOptions", { options: { challenge: "s1" } });
    jive.answer("auth:signIn", { sessionToken: "other", expiresAt: 5, username: ACCOUNT.username });
    jive.answer("sessions:signOut", ABSENT);
  });
  // Signing out drops what a test left kept.
  afterEach(async () => {
    await rememberSession("last", 5);
    await session.signOut();
  });

  test.each([{ reply: Reply.Unanswered() }, { reply: Reply.Unreachable() }, { reply: Reply.Breaks() }])(
    "sends the same sign-up again when the server $reply._tag, with no second passkey",
    async ({ reply }) => {
      jive.reply("auth:register", () => reply);
      await expect(session.createAccount()).rejects.toThrow();
      expect(stored()).toEqual(SIGNED_OUT);
      jive.reply("auth:register", () => opened);
      await session.createAccount();
      expect(jive.callsOf("auth:register")).toEqual([first, first]);
      expect(passkeys).toBe(1);
      expect(stored()).toEqual(kept("opened"));
    },
  );

  test("leaves one account when the first was made, and says to sign in", async () => {
    registerLosing(Reply.Unanswered());
    await expect(session.createAccount()).rejects.toBeInstanceOf(CallUnanswered);
    const maybeRefusal = await failureOf(session.createAccount());
    expect(formatFailure(Option.getOrThrow(maybeRefusal), "Couldn’t create your account.")).toBe(
      "This sign-up was already sent. Your account may already exist. Choose Sign in and use the passkey you just made. If that doesn’t work, create an account again.",
    );
    expect(accounts).toEqual(["c1"]);
    await session.signIn();
    expect(stored()).toEqual(kept("other"));
  });

  test("makes a new passkey once the server refused the sign-up", async () => {
    registerLosing(Reply.Unanswered());
    for (let press = 0; press < 3; press++) await expect(session.createAccount()).rejects.toThrow();
    expect(jive.callsOf("auth:register")).toEqual([first, first, second]);
  });

  const droppedBy = [
    { name: "signing in", run: () => session.signIn() },
    {
      name: "signing out",
      run: async () => {
        await rememberSession("elsewhere", 5);
        await session.signOut();
      },
    },
    {
      name: "starting with another account's phone link",
      run: async () => {
        jive.answer("signInRequests:claim", { status: "approved", sessionToken: "claimed", expiresAt: 5 });
        await session.claimPhoneLink({ requestId, claimSecret: "fixture-claim" });
      },
    },
  ];
  test.each(droppedBy)("is dropped by $name", async ({ run }) => {
    jive.reply("auth:register", () => Reply.Unanswered());
    await expect(session.createAccount()).rejects.toBeInstanceOf(CallUnanswered);
    await run();
    await expect(session.createAccount()).rejects.toBeInstanceOf(CallUnanswered);
    expect(jive.callsOf("auth:register")).toEqual([first, second]);
  });

  test("a second tap while it is being sent sends nothing", async () => {
    jive.reply("auth:register", () => opened);
    await Promise.all([session.createAccount(), session.createAccount()]);
    expect(jive.callsOf("auth:registrationOptions")).toHaveLength(1);
    expect(jive.callsOf("auth:register")).toEqual([first]);
  });

  test("ends no session", async () => {
    await rememberSession("first", 5);
    jive.reply("auth:register", () => Reply.Unanswered());
    await expect(session.createAccount()).rejects.toBeInstanceOf(CallUnanswered);
    registerLosing(Reply.Unanswered());
    accounts.push("c1");
    await expect(session.createAccount()).rejects.toThrow();
    expect(stored()).toEqual(kept("first"));
  });

  test("puts the challenge, the passkey's response and the session token in no storage, log or error", async () => {
    const SECRETS = ["secret_challenge", "secret_response", "secret_token"];
    const logs = (["log", "info", "warn", "error"] as const).map((level) => spyOn(console, level).mockImplementation(() => {}));
    try {
      jive.answer("auth:registrationOptions", { options: { ...CREATION_OPTIONS, challenge: "secret_challenge" } });
      passkeyPrompts.create = async () => Option.some({ id: "secret_response" });
      const failures: Array<unknown> = [];
      for (const reply of [Reply.Unanswered(), Reply.Unreachable(), Reply.Breaks()]) {
        jive.reply("auth:register", () => reply);
        failures.push(Option.getOrThrow(await failureOf(session.createAccount())));
      }
      const left = JSON.stringify([[...keystore], [...files]]);
      for (const secret of SECRETS) expect(left).not.toContain(secret);

      jive.answer("auth:register", { sessionToken: "secret_token", expiresAt: 5, username: ACCOUNT.username });
      await session.createAccount();
      // The keystore is where a session's token is kept.
      expect([...keystore].filter(([key, value]) => SECRETS.some((secret) => (key + value).includes(secret)))).toEqual([[TOKEN_KEY, "secret_token"]]);
      const said = Bun.inspect(failures, { depth: 10 }) + JSON.stringify([failures, [...files], logs.map((log) => log.mock.calls)]);
      for (const secret of SECRETS) expect(said).not.toContain(secret);
    } finally {
      for (const log of logs) log.mockRestore();
    }
  });
});

describe("approving a program's sign-in from this device", () => {
  beforeEach(async () => {
    await rememberSession("first", 5);
    jive.answer("signInRequests:approveOptions", { options: { challenge: "c1" } });
    jive.answer("signInRequests:approve", ABSENT);
  });

  test("takes the passkey, leaves the session, and trusts no machine by itself", async () => {
    await session.approveSignInRequest(untrusted);
    expect(jive.callsOf("signInRequests:approve")).toEqual([{ sessionToken: "first", requestId: "k57abc", challenge: "c1", response: { id: "used" } }]);
    expect(stored()).toEqual(kept("first"));
  });

  test("trusts the machine under the name the person gave, an empty one included", async () => {
    await session.approveSignInRequest(trustedAs(""));
    expect(jive.callsOf("signInRequests:approve")).toEqual([
      { sessionToken: "first", requestId: "k57abc", challenge: "c1", response: { id: "used" }, trustedMachineName: "" },
    ]);
  });

  test("with a closed passkey prompt approves nothing", async () => {
    passkeyPrompts.use = async () => Option.none();
    await expect(session.approveSignInRequest(untrusted)).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(jive.callsOf("signInRequests:approve")).toEqual([]);
  });

  test("approves nothing when another account signed in during the prompt", async () => {
    passkeyPrompts.use = pushedOver("second");
    await expect(session.approveSignInRequest(untrusted)).rejects.toThrow("Sign in");
    expect(jive.callsOf("signInRequests:approve")).toEqual([]);
  });
});

describe("turning Session admin on", () => {
  beforeEach(async () => {
    await rememberSession("first", 5);
    jive.answer("linkedDevices:sessionAdminChallenge", { options: { challenge: "c1" } });
    jive.answer("linkedDevices:turnOnSessionAdmin", ABSENT);
  });

  test("sends the push token of a phone that may notify", async () => {
    notifications.granted = true;
    await session.turnOnSessionAdmin();
    expect(jive.callsOf("linkedDevices:turnOnSessionAdmin")).toEqual([
      { sessionToken: "first", challenge: "c1", response: { id: "used" }, expoPushToken: notifications.token },
    ]);
  });

  test("leaves the push token out when the phone may not notify", async () => {
    await session.turnOnSessionAdmin();
    expect(jive.callsOf("linkedDevices:turnOnSessionAdmin")).toEqual([{ sessionToken: "first", challenge: "c1", response: { id: "used" } }]);
  });

  test("turns nothing on when another account signed in during the prompt, or the prompt was closed", async () => {
    passkeyPrompts.use = pushedOver("second");
    await expect(session.turnOnSessionAdmin()).rejects.toThrow("Sign in");
    passkeyPrompts.use = async () => Option.none();
    await expect(session.turnOnSessionAdmin()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(jive.callsOf("linkedDevices:turnOnSessionAdmin")).toEqual([]);
  });
});

describe("this phone's passkey", () => {
  beforeEach(async () => {
    await rememberSession("first", 5);
    jive.answer("auth:addPasskeyOptions", { options: CREATION_OPTIONS });
    jive.answer("auth:addPasskey", ABSENT);
  });
  const alreadyHere = async () => {
    throw new Error("DomError: InvalidStateError - One of the excluded credentials exists");
  };

  test("is sent to the account", async () => {
    expect(await session.addPasskeyHere()).toEqual({ kind: "added" });
    expect(jive.callsOf("auth:addPasskey")).toEqual([{ sessionToken: "first", challenge: "c1", response: { id: "created" } }]);
  });

  test("that is here already is added, and nothing is sent", async () => {
    passkeyPrompts.create = alreadyHere;
    expect(await session.addPasskeyHere()).toEqual({ kind: "added" });
    expect(jive.callsOf("auth:addPasskey")).toEqual([]);
  });

  test("a refusal of the server's says why, and being out of reach stays an error", async () => {
    jive.reply("auth:addPasskeyOptions", () => Reply.Refuses({ reason: "Adding a passkey takes one this account already has." }));
    expect(await session.addPasskeyHere()).toEqual({
      kind: "refused",
      problem:
        "Couldn’t add a passkey on this phone. You need to confirm with a passkey already on this account. Try again and pick one of this account’s existing passkeys.",
    });
    jive.reply("auth:addPasskeyOptions", () => Reply.Unreachable());
    await expect(session.addPasskeyHere()).rejects.toBeInstanceOf(ConvexNetworkError);
  });

  test("a closed prompt is an error, never a passkey", async () => {
    passkeyPrompts.create = async () => Option.none();
    await expect(session.addPasskeyHere()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(jive.callsOf("auth:addPasskey")).toEqual([]);
  });

  test("a second one from Keychain asks for one the account has, then makes a new one", async () => {
    jive.answer("keychain:addPasskeyChallenge", { options: { challenge: "c1" } });
    jive.answer("keychain:authorizeAddPasskey", { options: { ...CREATION_OPTIONS, challenge: "c2" } });
    await session.addPasskey();
    expect(jive.callsOf("keychain:authorizeAddPasskey")).toEqual([{ sessionToken: "first", challenge: "c1", response: { id: "used" } }]);
    expect(jive.callsOf("auth:addPasskey")).toEqual([{ sessionToken: "first", challenge: "c2", response: { id: "created" } }]);
    passkeyPrompts.create = alreadyHere;
    await expect(session.addPasskey()).rejects.toThrow(/already saved on this device/i);
  });
});

describe("claiming the session a computer approved", () => {
  const link = { requestId, claimSecret: "fixture-claim" };
  test("keeps it here", async () => {
    jive.answer("signInRequests:claim", { status: "approved", sessionToken: "claimed", expiresAt: 5 });
    await session.claimPhoneLink(link);
    expect(jive.callsOf("signInRequests:claim")).toEqual([{ requestId: "k57abc", claimSecret: "fixture-claim" }]);
    expect(stored()).toEqual(kept("claimed"));
  });

  test.each([
    { status: "pending", problem: /hasn’t been approved yet/i },
    { status: "gone", problem: /phone link expired/i },
  ])("opens none while it is $status", async ({ status, problem }) => {
    jive.answer("signInRequests:claim", { status });
    await expect(session.claimPhoneLink(link)).rejects.toThrow(problem);
    expect(stored()).toEqual(SIGNED_OUT);
  });
});

describe("loading the session", () => {
  beforeEach(async () => {
    await rememberSession("first", 5);
    jive.answer("accounts:me", { ...ACCOUNT, sessionExpiresAt: 8 });
    jive.answer("sessions:renew", { username: ACCOUNT.username, sessionExpiresAt: 8 });
  });
  const loaded = (renewOnForeground = false) => session.loadLiveSession(renewOnForeground);

  test("names its account once the server accepts it", async () => {
    expect(await loaded()).toMatchObject(Option.some({ token: "first", account: ACCOUNT }));
    expect(jive.callsOf("sessions:renew")).toEqual([]);
  });

  test("on coming to the front renews it and stores when it ends", async () => {
    expect(await loaded(true)).toMatchObject(Option.some({ token: "first", account: ACCOUNT }));
    expect(stored()).toEqual(kept("first", 8));
  });

  test("is none signed out, and what an earlier session left is deleted", async () => {
    keystore.delete(TOKEN_KEY);
    keystore.set("jive.session.place", "left behind");
    expect(await loaded()).toEqual(Option.none());
    expect(keystore.size).toBe(0);
    expect(jive.calls).toEqual([]);
  });

  test.each([
    { name: "no account", refuse: () => jive.answer("accounts:me", ABSENT), renewOnForeground: false },
    { name: "no renewal", refuse: () => jive.answer("sessions:renew", ABSENT), renewOnForeground: true },
  ])("ends the session when the server answers $name", async ({ refuse, renewOnForeground }) => {
    let ended = 0;
    const stop = onSessionEnded(() => {
      ended++;
    });
    refuse();
    expect(await loaded(renewOnForeground)).toEqual(Option.none());
    stop();
    expect(ended).toBe(1);
    expect(stored()).toEqual(SIGNED_OUT);
  });

  test("ends the session when the server says it ended", async () => {
    jive.reply("accounts:me", () => Reply.Refuses({ reason: ENDED }));
    await expect(loaded()).rejects.toMatchObject({ data: ENDED });
    expect(stored()).toEqual(SIGNED_OUT);
  });

  test.each([{ reply: Reply.Unreachable() }, { reply: Reply.Breaks() }, { reply: Reply.Unanswered() }])(
    "keeps the session when the server $reply._tag, and says so",
    async ({ reply }) => {
      jive.reply("accounts:me", () => reply);
      await expect(loaded()).rejects.toThrow();
      expect(stored()).toEqual(kept("first"));
    },
  );

  test("keeps the session when its renewal gets no answer, and says so", async () => {
    jive.reply("sessions:renew", () => Reply.Unanswered());
    await expect(loaded(true)).rejects.toBeInstanceOf(CallUnanswered);
    expect(stored()).toEqual(kept("first"));
  });

  test("never answers for a session that was replaced meanwhile", async () => {
    jive.reply("accounts:me", async ({ sessionToken }) => {
      if (sessionToken === "first") await rememberSession("second", 9);
      return Reply.Answers({ value: { ...ACCOUNT, username: "of-" + String(sessionToken), sessionExpiresAt: 8 } });
    });
    expect(await loaded()).toMatchObject(Option.some({ token: "second", account: { username: "of-second" } }));
  });

  test("the account's name alone, for the page after adding a phone", async () => {
    expect(await session.loadSignedInAccount()).toMatchObject(Option.some({ username: ACCOUNT.username }));
    jive.answer("accounts:me", ABSENT);
    expect(await session.loadSignedInAccount()).toEqual(Option.none());
  });
});

describe("the session an earlier launch saved", () => {
  /** A file as today's app writes it, for the account `accounts:me` names. */
  const saveAccount = (value: unknown) => {
    const owner = `7 ${ACCOUNT.username}`.replace(" ", "=20");
    files.set("cache/live-data/owner", JSON.stringify({ username: ACCOUNT.username, createdAt: 7 }));
    files.set(`cache/live-data/${owner}/jive/accounts=3Ame/=7B=7D`, JSON.stringify({ shape: shapes["accounts:me"], value }));
  };

  test("opens on the account that was saved", async () => {
    await rememberSession("first", 5);
    saveAccount({ ...ACCOUNT, sessionExpiresAt: 8 });
    expect(await session.savedSession()).toEqual(Option.some({ token: "first", account: ACCOUNT }));
    expect(jive.calls).toEqual([]);
  });

  test("is none signed out, with nothing saved, or with an account of another shape", async () => {
    saveAccount({ ...ACCOUNT, sessionExpiresAt: 8 });
    expect(await session.savedSession()).toEqual(Option.none());
    await rememberSession("first", 5);
    expect(await session.savedSession()).toEqual(Option.none());
    saveAccount(ABSENT);
    expect(await session.savedSession()).toEqual(Option.none());
  });
});

const { default: shapes } = await import("./convex/liveData/resultShapes.json");
