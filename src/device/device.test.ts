import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Option } from "effect";
import { orAbsent } from "../testDoubles/absent";
import { CREATION_OPTIONS } from "../testDoubles/test/jiveServer";
import { keystore, passkeyPrompts, resetPhone } from "../testDoubles/phone";

/** Where each platform keeps the session token, and what its passkey prompt gives back. */

const prompted: Array<unknown> = [];
await mock.module("@simplewebauthn/browser", () => ({
  startRegistration: async (options: unknown) => {
    prompted.push(options);
    return { id: "created" };
  },
  startAuthentication: async (options: unknown) => {
    prompted.push(options);
    return { id: "used" };
  },
}));

const TOKEN_KEY = "jive.session.token";
const EXPIRY_KEY = "jive.session.expiresAt";

/** A browser's `sessionStorage`, which throws once `blocked`, and which won't delete the keys in `undeletable`. */
const tab = { stored: new Map<string, string>(), blocked: false, undeletable: new Set<string>() };
const using = <A>(use: () => A): A => {
  if (tab.blocked) throw new Error("The operation is insecure.");
  return use();
};
const hadStorage = "sessionStorage" in globalThis;
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => using(() => orAbsent(Option.fromUndefinedOr(tab.stored.get(key)))),
    setItem: (key: string, value: string) => using(() => tab.stored.set(key, value)),
    removeItem: (key: string) =>
      using(() => {
        if (tab.undeletable.has(key)) throw new Error("The operation is insecure.");
        tab.stored.delete(key);
      }),
  },
});
afterAll(() => {
  if (!hadStorage) Reflect.deleteProperty(globalThis, "sessionStorage");
});

const { readCreationOptions } = await import("./passkeyOptions");
const { deviceCredentials: phone } = await import("./index");
const { deviceCredentials: browser, createBrowserCredentials } = await import("./index.web");
const { CleanupUnfinished, createSessionState } = await import("../sessionState");

beforeEach(() => {
  resetPhone();
  tab.stored.clear();
  tab.blocked = false;
  tab.undeletable.clear();
  prompted.length = 0;
});

const token = (device: typeof phone) => device.getStoredToken();

describe.each([
  { name: "a phone", device: phone, stored: keystore },
  { name: "a browser", device: browser, stored: tab.stored },
])("on $name", ({ device, stored }) => {
  test("the token is kept until it is forgotten, under the name an earlier version used", async () => {
    expect(await token(device)).toEqual(Option.none());
    await device.storeToken("first");
    expect(Object.fromEntries(stored)).toEqual({ [TOKEN_KEY]: "first" });
    expect(await token(device)).toEqual(Option.some("first"));
    await device.forgetToken();
    expect(await token(device)).toEqual(Option.none());
    expect(stored.size).toBe(0);
  });

  test("the expiry is a number, and none deletes it", async () => {
    await device.storeSessionExpiry(1_796_594_367_231);
    expect(Object.fromEntries(stored)).toEqual({ [EXPIRY_KEY]: "1796594367231" });
    await device.storeSessionExpiry(0);
    expect(Object.fromEntries(stored)).toEqual({ [EXPIRY_KEY]: "0" });
    await device.forgetSessionExpiry();
    expect(stored.size).toBe(0);
  });
});

describe("a browser that blocks storage", () => {
  test("from the start is signed out, and nothing it does fails", async () => {
    const blocked = createBrowserCredentials();
    tab.stored.set(TOKEN_KEY, "first");
    tab.blocked = true;
    expect(await token(blocked)).toEqual(Option.none());
    await blocked.storeToken("second");
    await blocked.storeSessionExpiry(5);
    await blocked.forgetSessionExpiry();
    await blocked.forgetToken();
    tab.blocked = false;
    expect(Object.fromEntries(tab.stored)).toEqual({ [TOKEN_KEY]: "first" });
  });

  test("once a token was kept says that it may still be there, and never that nobody is signed in", async () => {
    const page = createBrowserCredentials();
    await page.storeToken("first");
    tab.blocked = true;
    const says = "Your browser no longer lets Jive use its storage.";
    await expect(token(page)).rejects.toThrow(says);
    await expect(page.forgetToken()).rejects.toThrow(says);
    await expect(page.forgetSessionExpiry()).rejects.toThrow(says);
    tab.blocked = false;
    await page.forgetToken();
    expect(await token(page)).toEqual(Option.none());
  });
});

describe("signing out on the website", () => {
  /** The page opened anew in the same tab: what is stored is still there, and nothing is remembered. */
  const openPage = () => createSessionState({ limitMs: 1_000, credentials: createBrowserCredentials() });
  const signedIn = async () => {
    const session = openPage();
    await session.rememberSession("first", 5);
    return session;
  };
  const expectNothingLeft = async () => {
    await openPage().forgetCachesIfSignedOut();
    expect(await openPage().getSessionToken()).toEqual(Option.none());
    expect(tab.stored.size).toBe(0);
  };
  const expectNextSession = async () => {
    await openPage().rememberSession("second", 6);
    expect(Object.fromEntries(tab.stored)).toEqual({ [TOKEN_KEY]: "second", [EXPIRY_KEY]: "6" });
    expect(await openPage().getSessionToken()).toEqual(Option.some("second"));
  };

  test("with an expiry that can't be deleted says so, and keeps the next session out until it is gone, also after a reload", async () => {
    const session = await signedIn();
    tab.undeletable.add(EXPIRY_KEY);
    await expect(session.endSession("first")).rejects.toBeInstanceOf(CleanupUnfinished);
    expect(Object.fromEntries(tab.stored)).toEqual({ [EXPIRY_KEY]: "5" });
    await expect(session.rememberSession("second", 6)).rejects.toBeInstanceOf(CleanupUnfinished);
    await expect(session.forgetCachesIfSignedOut()).rejects.toBeInstanceOf(CleanupUnfinished);
    tab.undeletable.clear();
    await expectNothingLeft();
    await expectNextSession();
  });

  test.each([
    { name: "a token", keys: [TOKEN_KEY], left: { [TOKEN_KEY]: "first" } },
    { name: "a token and an expiry", keys: [TOKEN_KEY, EXPIRY_KEY], left: { [TOKEN_KEY]: "first", [EXPIRY_KEY]: "5" } },
  ])("with $name that can't be deleted tells nobody they are signed out, and can be tried again after a reload", async ({ keys, left }) => {
    const session = await signedIn();
    let ended = 0;
    session.onSessionEnded(() => ended++);
    for (const key of keys) tab.undeletable.add(key);
    await expect(session.endSession("first")).rejects.toThrow("Your browser no longer lets Jive use its storage.");
    expect(ended).toBe(0);
    expect(Object.fromEntries(tab.stored)).toEqual(left);
    const reloaded = openPage();
    expect(await reloaded.getSessionToken()).toEqual(Option.some("first"));
    tab.undeletable.clear();
    await reloaded.endSession("first");
    await expectNothingLeft();
    await expectNextSession();
  });
});

describe("a passkey", () => {
  const options = readCreationOptions({ ...CREATION_OPTIONS, timeout: 60_000 });

  test("is what the phone's prompt gives", async () => {
    expect(await phone.createPasskey(options)).toEqual({ id: "created" });
    expect(await phone.usePasskey(options)).toEqual({ id: "used" });
  });

  test("closed at the phone's prompt is an error a page reads as closed, never an answer", async () => {
    passkeyPrompts.create = async () => Option.none();
    passkeyPrompts.use = async () => Option.none();
    await expect(phone.createPasskey(options)).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(phone.usePasskey(options)).rejects.toMatchObject({ name: "NotAllowedError" });
  });

  test("is asked for with the server's options as they came", async () => {
    expect(await browser.createPasskey(options)).toEqual({ id: "created" });
    expect(await browser.usePasskey(options)).toEqual({ id: "used" });
    const sent = { ...CREATION_OPTIONS, timeout: 60_000 };
    expect(prompted).toEqual([{ optionsJSON: sent }, { optionsJSON: sent }]);
  });
});
