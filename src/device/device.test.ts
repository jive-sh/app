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

/** A browser's `sessionStorage`, which throws once `blocked`. */
const tab = { stored: new Map<string, string>(), blocked: false };
const using = <A>(use: () => A): A => {
  if (tab.blocked) throw new Error("The operation is insecure.");
  return use();
};
const hadStorage = "sessionStorage" in globalThis;
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => using(() => orAbsent(Option.fromUndefinedOr(tab.stored.get(key)))),
    setItem: (key: string, value: string) => using(() => tab.stored.set(key, value)),
    removeItem: (key: string) => using(() => tab.stored.delete(key)),
  },
});
afterAll(() => {
  if (!hadStorage) Reflect.deleteProperty(globalThis, "sessionStorage");
});

const { readCreationOptions } = await import("./passkeyOptions");
const { deviceCredentials: phone } = await import("./index");
const { deviceCredentials: browser } = await import("./index.web");

beforeEach(() => {
  resetPhone();
  tab.stored.clear();
  tab.blocked = false;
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
  test("is signed out, and nothing it does fails", async () => {
    tab.stored.set(TOKEN_KEY, "first");
    tab.blocked = true;
    expect(await token(browser)).toEqual(Option.none());
    await browser.storeToken("second");
    await browser.storeSessionExpiry(5);
    await browser.forgetSessionExpiry();
    await browser.forgetToken();
    tab.blocked = false;
    expect(Object.fromEntries(tab.stored)).toEqual({ [TOKEN_KEY]: "first" });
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
