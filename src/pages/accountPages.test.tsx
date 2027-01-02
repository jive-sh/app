import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Option } from "effect";

import { holds } from "../appUpdate/holds";
import { ABSENT } from "../testDoubles/absent";
import { arrival, openApp, resetApp, returnToApp, servers, TOKEN, type DrawnApp } from "../testDoubles/drawnApp";
import { CREATION_OPTIONS } from "../testDoubles/test/jiveServer";
import { files, fileSystem, keystore, passkeyPrompts, refusedWrites, slowKeys, slowWrites } from "../testDoubles/phone";
import { nothing, refusing, unanswered, unreachable, walk } from "../testDoubles/walk";

/** The pages under Account and signing in, drawn whole in each of their states. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const DAY = 24 * 60 * 60_000;

beforeEach(async () => {
  setSystemTime(NOW);
  slowKeys.clear();
  slowWrites.clear();
  await resetApp();
  servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: DEVICES });
});
afterAll(() => {
  setSystemTime();
});

const PHONE = {
  deviceId: "d1",
  kind: "phone",
  name: "Pixel 10 Pro",
  osName: "Pixel 10 Pro",
  activeNow: true,
  thisDevice: true,
  signedIn: true,
  sessionAdmin: true,
  lastActiveAt: NOW,
};
const LAPTOP = {
  deviceId: "d2",
  kind: "computer",
  name: "Work laptop",
  osName: "Example laptop",
  keyName: "plain-copper-lantern",
  trusted: true,
  activeNow: false,
  lastActiveAt: NOW - 2 * DAY,
  thisDevice: false,
  signedIn: true,
  sessionAdmin: false,
  sessionStartedAt: NOW - 3 * DAY,
};
const UNTRUSTED = { deviceId: "d3", kind: "computer", trusted: false, activeNow: false, thisDevice: false, signedIn: false, sessionAdmin: true };
const NAMELESS = { deviceId: "d4", kind: "unknown", activeNow: false, thisDevice: false, signedIn: false, sessionAdmin: false };
const DEVICES = [LAPTOP, PHONE, UNTRUSTED, NAMELESS];

describe("Sessions", () => {
  test("lists the devices, and each of their changes", async () => {
    servers.answer("linkedDevices:history", [
      { at: NOW - DAY, event: "signIn", outcome: "signedIn", location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 1, longitude: 2 } },
      {
        at: NOW - 2 * DAY,
        event: "request",
        outcome: "approved",
        approvedBy: { deviceId: "d1", name: "Pixel 10 Pro" },
        programs: [["skill-sync", "jive login"]],
      },
      { at: NOW - 3 * DAY, event: "request", outcome: "refused", approvedBy: { deviceId: "d1" }, location: { latitude: 1, longitude: 2 } },
    ]);
    const app = await openApp();
    await walk(app, [
      ["the devices", nothing],
      ["its history", () => app.press("History of Work laptop")],
      ["its history hidden", () => app.press("Hide history of Work laptop")],
      ["renaming", () => app.press("Rename Work laptop")],
      ["a new name", () => app.type("Name for Work laptop", "Desk")],
      [
        "a name the server refuses",
        async () => {
          servers.reply("linkedDevices:rename", refusing("That device is not one of this account's devices."));
          await app.press("Save");
        },
      ],
      [
        "a name it takes",
        async () => {
          servers.reply("linkedDevices:rename", async () => ABSENT);
          await app.press("Save");
        },
      ],
      ["trusting", () => app.press("Trust unknown")],
      ["trusting given up", () => app.press("Cancel")],
      ["forgetting", () => app.press("Forget Work laptop")],
      ["forgetting given up", () => app.press("Cancel")],
    ]);
    expect(servers.callsOf("linkedDevices:rename")).toEqual([
      { sessionToken: TOKEN, deviceId: "d2", name: "Desk" },
      { sessionToken: TOKEN, deviceId: "d2", name: "Desk" },
    ]);
  });

  test("calls the server for each button", async () => {
    for (const name of ["trust", "untrust", "forget", "signOut", "turnOffSessionAdmin"]) servers.reply("linkedDevices:" + name, async () => ABSENT);
    const app = await openApp();
    await app.press("Trust unknown");
    await app.type("Name for unknown", "Server");
    await app.press("Trust");
    await app.press("Untrust Work laptop");
    await app.press("Log out Work laptop");
    await app.press("Forget Work laptop");
    await app.press("Confirm forget Work laptop");
    await app.press("Session admin");
    expect(servers.calls.filter(({ name }) => name.startsWith("linkedDevices:"))).toEqual([
      { name: "linkedDevices:trust", args: { sessionToken: TOKEN, deviceId: "d3", nickname: "Server" } },
      { name: "linkedDevices:untrust", args: { sessionToken: TOKEN, deviceId: "d2" } },
      { name: "linkedDevices:signOut", args: { sessionToken: TOKEN, deviceId: "d2" } },
      { name: "linkedDevices:forget", args: { sessionToken: TOKEN, deviceId: "d2" } },
      { name: "linkedDevices:turnOffSessionAdmin", args: { sessionToken: TOKEN, deviceId: "d1" } },
    ]);
    await app.close();
  });

  test("on a device that is no session admin offers neither Log out nor Forget for another", async () => {
    servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: [{ ...PHONE, sessionAdmin: false }, LAPTOP] });
    const app = await openApp();
    await walk(app, [["no session admin", nothing]]);
  });

  test("waits for the list, and says when it can't be read", async () => {
    servers.fail("linkedDevices:list", new TypeError("Network request failed"));
    const app = await openApp();
    await walk(app, [["out of reach", nothing]]);
  });

  test("logging out that the server doesn't hear of stays signed in and says so", async () => {
    servers.reply("sessions:signOut", unreachable);
    const app = await openApp();
    await walk(app, [
      ["still signed in", () => app.press("Log out")],
      [
        "signed out",
        async () => {
          servers.reply("sessions:signOut", async () => ABSENT);
          await app.press("Log out");
        },
      ],
    ]);
    expect(keystore.size).toBe(0);
  });

  test("logging out that the phone can't finish stays signed in and says so, until trying again does", async () => {
    servers.reply("sessions:signOut", async () => ABSENT);
    const app = await openApp();
    const refused = Promise.reject(new Error("The keystore refused"));
    refused.catch(() => {});
    slowWrites.set("jive.session.token", refused);
    await app.press("Log out");
    expect(app.texts()).toContain("Couldn’t sign out. An unexpected error stopped this request. Try again in a moment.");
    expect(app.texts()).not.toContain("Create an account");
    expect(Option.fromUndefinedOr(keystore.get("jive.session.token"))).toEqual(Option.some(TOKEN));

    slowWrites.clear();
    await app.press("Log out");
    expect(app.texts()).toContain("Create an account");
    expect(keystore.size).toBe(0);
    await app.close();
  });

  test("logging out with data the phone can't delete says so, and offers no sign-in until it is deleted, also after the app is opened again", async () => {
    servers.reply("sessions:signOut", async () => ABSENT);
    const app = await openApp();
    fileSystem.deletes = false;
    await app.press("Log out");
    expect(Option.fromUndefinedOr(keystore.get("jive.session.token"))).toEqual(Option.none());
    expect(app.texts()).toContain("Couldn’t finish signing out.");
    expect(app.texts()).toContain(
      "Some of the last account’s data couldn’t be deleted from this device. Try again. If that doesn’t work, restart your device, or uninstall Jive and install it again.",
    );
    expect(app.pressable()).not.toContain("Sign in");
    await app.press("Retry");
    expect(app.texts()).toContain("Couldn’t finish signing out.");
    await app.close();

    const reopened = await openApp({ signedIn: false });
    expect(reopened.texts()).toContain("Couldn’t finish signing out.");
    expect(reopened.pressable()).not.toContain("Sign in");
    fileSystem.deletes = true;
    await reopened.press("Retry");
    expect(reopened.pressable()).toContain("Sign in");
    expect(files.size).toBe(0);
    await reopened.close();
  });

  test("logging out holds off an update until the server has answered", async () => {
    const answer = Promise.withResolvers<unknown>();
    servers.reply("sessions:signOut", () => answer.promise);
    const app = await openApp();
    expect(holds.getHolding()).toEqual([]);
    await app.press("Log out");
    expect(holds.getHolding()).toEqual(["signOut"]);
    answer.resolve(ABSENT);
    await app.settle();
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });
});

describe("the page the app was left on", () => {
  const isOpen = (tab: string) => `"aria-label":"${tab}","aria-selected":true`;
  const leaveOnKeychain = async () => {
    const app = await openApp();
    await app.press("Keychain");
    await app.close();
  };

  test("opens again for the same account", async () => {
    await leaveOnKeychain();
    const app = await openApp();
    expect(app.tree()).toContain(isOpen("Keychain"));
    await app.close();
  });

  test("never opens for another account", async () => {
    await leaveOnKeychain();
    servers.answer("accounts:me", { username: "cedar-hill-lake", createdAt: 8, passkeys: [], sessionExpiresAt: NOW + DAY });
    files.clear();
    const app = await openApp();
    expect(app.tree()).toContain(isOpen("Sessions"));
    await app.close();
  });

  test("gives way to a link", async () => {
    await leaveOnKeychain();
    arrival.maybeUrl = Option.some("https://jive.sh/profile");
    const app = await openApp();
    expect(app.tree()).toContain(isOpen("Profile"));
    await app.close();
  });

  test("holds off no update while the phone is still reading it", async () => {
    await leaveOnKeychain();
    const answer = Promise.withResolvers<void>();
    slowKeys.set("jive.session.place", answer.promise);
    const app = await openApp();
    expect(app.tree()).not.toContain(isOpen("Keychain"));
    expect(holds.getHolding()).toEqual([]);
    slowKeys.clear();
    answer.resolve();
    await app.settle();
    expect(app.tree()).toContain(isOpen("Keychain"));
    await app.close();
  });
});

test("an account the server no longer has signs the app out", async () => {
  const app = await openApp();
  servers.answer("accounts:me", ABSENT);
  await app.settle();
  expect(app.texts()).toContain("Create an account");
  expect(keystore.size).toBe(0);
  await app.close();
});

test("an account the server no longer has is offered no sign-in while its data is still on the phone, and coming back to the app tries again", async () => {
  const app = await openApp();
  fileSystem.deletes = false;
  servers.answer("accounts:me", ABSENT);
  await app.settle();
  expect(app.texts()).toContain("Couldn’t finish signing out.");
  expect(app.pressable()).not.toContain("Sign in");
  fileSystem.deletes = true;
  await returnToApp();
  await app.settle();
  expect(app.pressable()).toContain("Sign in");
  expect(files.size).toBe(0);
  await app.close();
});

test("an account the server no longer has, whose session the phone can't delete, is offered Retry and no sign-in", async () => {
  const app = await openApp();
  refusedWrites.set("jive.session.token", Infinity);
  servers.answer("accounts:me", ABSENT);
  await app.settle();
  expect(app.texts()).toContain("Couldn’t sign out.");
  expect(app.pressable()).not.toContain("Sign in");
  refusedWrites.clear();
  await app.press("Retry");
  expect(app.pressable()).toContain("Sign in");
  expect(Option.fromUndefinedOr(keystore.get("jive.session.token"))).toEqual(Option.none());
  await app.close();
});

describe("signing in", () => {
  test("creates an account, or signs in, and says why neither worked", async () => {
    servers.reply("auth:registrationOptions", unreachable);
    servers.reply("auth:signInOptions", async () => ({ options: { challenge: "c1" } }));
    const app = await openApp({ signedIn: false });
    await walk(app, [
      ["ready", nothing],
      ["out of reach", () => app.press("Create an account")],
      [
        "a passkey Jive doesn't know",
        async () => {
          servers.reply("auth:signIn", refusing("That passkey is not registered with Jive."));
          await app.press("Sign in");
        },
      ],
      [
        "signed in",
        async () => {
          servers.reply("auth:signIn", async () => ({ sessionToken: "opened", expiresAt: NOW + DAY, username: "amber-river-stone" }));
          await app.press("Sign in");
        },
      ],
    ]);
  });

  test("sends a sign-up without an answer again as it was, also after leaving the app, and offers Sign in when it had arrived", async () => {
    let passkeys = 0;
    passkeyPrompts.create = async () => Option.some({ id: `created${++passkeys}` });
    servers.reply("auth:registrationOptions", async () => ({ options: CREATION_OPTIONS }));
    servers.reply("auth:register", unanswered("auth:register"));
    const app = await openApp({ signedIn: false });
    await app.pressTwice("Create an account");
    expect(app.texts()).toContain(
      "Jive’s server didn’t confirm this in time. It may still have gone through. Try again now: it won’t make a second account. After five minutes, sign in with the passkey you just made instead.",
    );
    const sent = { challenge: "c1", response: { id: "created1" } };
    expect(servers.callsOf("auth:register")).toEqual([sent]);

    await returnToApp();
    await app.settle();
    const alreadySent = "This sign-up was already sent. Sign in with the passkey you just made. If that opens no account, create one again.";
    servers.reply("auth:register", refusing(alreadySent));
    await app.press("Create an account");
    expect(app.texts()).toContain(
      "This sign-up was already sent. Your account may already exist. Choose Sign in and use the passkey you just made. If that doesn’t work, create an account again.",
    );
    expect(servers.callsOf("auth:register")).toEqual([sent, sent]);
    expect(passkeys).toBe(1);

    servers.reply("auth:signInOptions", async () => ({ options: { challenge: "c2" } }));
    servers.reply("auth:signIn", async () => ({ sessionToken: "opened", expiresAt: NOW + DAY, username: "amber-river-stone" }));
    await app.press("Sign in");
    expect(app.pressable()).toContain("Log out");
    await app.close();
  });
});

describe("Keychain", () => {
  const passkeys = [
    { passkeyId: "p1", name: "iCloud Keychain", addedAt: NOW - 40 * DAY, lastUsedAt: NOW, usedByThisDevice: true },
    { passkeyId: "p2", addedAt: NOW - 3 * DAY, usedByThisDevice: false },
  ];

  test("shows passkeys and their changes", async () => {
    servers.answer("keychain:list", { passkeys });
    servers.reply("keychain:renamePasskey", async () => ABSENT);
    const app = await openApp();
    await walk(app, [
      ["passkeys", () => app.press("Keychain")],
      ["renaming", () => app.press("Rename Passkey")],
      ["a new name", () => app.type("Name for Passkey", "Phone")],
      ["renamed", () => app.press("Save")],
      [
        "asking to remove one, refused",
        async () => {
          servers.reply("keychain:removePasskeyChallenge", refusing("Removing a passkey takes another of this account's passkeys."));
          await app.press("Remove Passkey");
        },
      ],
      [
        "what removing one signs out",
        async () => {
          const endsSessions = [
            { deviceId: "d1", name: "Pixel 10 Pro", thisDevice: true },
            { deviceId: "d2", thisDevice: false },
          ];
          servers.reply("keychain:removePasskeyChallenge", async () => ({ options: { challenge: "c1" }, endsSessions }));
          await app.press("Remove Passkey");
        },
      ],
      [
        "a closed prompt",
        async () => {
          passkeyPrompts.use = async () => {
            throw new Error("UserCancelled");
          };
          await app.press("Remove Passkey for good");
        },
      ],
    ]);
    expect(servers.callsOf("keychain:renamePasskey")).toEqual([{ sessionToken: TOKEN, passkeyId: "p2", name: "Phone" }]);
  });

  test("a name being typed holds off an update until it is saved", async () => {
    servers.answer("keychain:list", { passkeys });
    servers.reply("keychain:renamePasskey", async () => ABSENT);
    const app = await openApp();
    await app.press("Keychain");
    expect(holds.getHolding()).toEqual([]);
    await app.press("Rename Passkey");
    await app.type("Name for Passkey", "Phone");
    expect(holds.getHolding()).toEqual(["form"]);
    await app.press("Save");
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });

  test("offers no Remove for the only passkey, and says when it can't be read", async () => {
    servers.answer("keychain:list", { passkeys: passkeys.slice(0, 1) });
    const app = await openApp();
    await walk(app, [
      ["one passkey", () => app.press("Keychain")],
      [
        "out of reach",
        async () => {
          servers.fail("keychain:list", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
  });
});

describe("Preferences", () => {
  test("shows the saved choices, and saves a new one", async () => {
    servers.answer("accounts:preferences", { appearance: "dark", theme: "slate", tabStyle: "boxed" });
    servers.reply("accounts:setPreferences", async () => ({}));
    const app = await openApp();
    await walk(app, [
      ["the saved choices", () => app.press("Preferences")],
      [
        "one that can't be saved",
        async () => {
          servers.reply("accounts:setPreferences", unreachable);
          await app.press("Light");
        },
      ],
    ]);
    expect(servers.callsOf("accounts:setPreferences")).toEqual([{ sessionToken: TOKEN, appearance: "light" }]);
  });

  /** Replies to the next save with what `reply` comes to, once the test lets it. */
  const holdSave = (reply: () => Promise<unknown>) => {
    const held = Promise.withResolvers<void>();
    servers.reply("accounts:setPreferences", async () => {
      await held.promise;
      return await reply();
    });
    return held;
  };
  const MAYBE_SAVED = "Jive’s server didn’t confirm this in time. It may still have gone through. If this page doesn’t show your choice, choose it again.";
  const openPreferences = async () => {
    const app = await openApp();
    await app.press("Preferences");
    return app;
  };
  /** The server's live answer, as it is pushed to an open app. */
  const push = async (app: DrawnApp, preferences: object) => {
    servers.answer("accounts:preferences", preferences);
    await app.settle();
  };

  test("a choice shows at once, and stays shown until the server's own answer replaces it", async () => {
    servers.answer("accounts:preferences", { appearance: "dark" });
    const save = holdSave(async () => ({ appearance: "light" }));
    const app = await openPreferences();
    await app.press("Light");
    expect(app.texts()).toContain("✓ Light");
    save.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ Light");
    await push(app, { appearance: "light" });
    expect(app.texts()).toContain("✓ Light");
    await push(app, { appearance: "system" });
    expect(app.texts()).toContain("✓ System");
    await app.close();
  });

  const unsaved = [
    {
      how: "is refused",
      reply: refusing("Not now."),
      says: "Couldn’t save your preferences. The server couldn’t complete that request. Try again in a moment.",
    },
    {
      how: "can't be sent offline",
      reply: unreachable,
      says: "Couldn’t save your preferences. Couldn’t reach the server. Check your internet connection and try again.",
    },
    { how: "isn't answered", reply: unanswered("accounts:setPreferences"), says: MAYBE_SAVED },
  ];
  test.each(unsaved)("a choice whose save $how goes back to the last confirmed one, says so, and can be made again", async ({ reply, says }) => {
    servers.answer("accounts:preferences", { appearance: "dark", theme: "slate" });
    const save = holdSave(reply);
    const app = await openPreferences();
    await app.press("Light");
    expect(app.texts()).toContain("✓ Light");
    save.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ Dark");
    expect(app.texts()).toContain("✓ Slate");
    expect(app.texts()).toContain(says);

    servers.reply("accounts:setPreferences", async () => ({}));
    await app.press("Light");
    expect(app.texts()).toContain("✓ Light");
    expect(app.texts()).not.toContain(says);
    const sent = { sessionToken: TOKEN, appearance: "light" };
    expect(servers.callsOf("accounts:setPreferences")).toEqual([sent, sent]);
    await app.close();
  });

  test("a save without an answer that had arrived shows once the app is connected again", async () => {
    servers.answer("accounts:preferences", { appearance: "dark" });
    servers.reply("accounts:setPreferences", unanswered("accounts:setPreferences"));
    const app = await openPreferences();
    await app.press("Light");
    expect(app.texts()).toContain("✓ Dark");
    await push(app, { appearance: "light" });
    expect(app.texts()).toContain("✓ Light");
    expect(servers.callsOf("accounts:setPreferences")).toHaveLength(1);
    await app.close();
  });

  test("an unanswered save that arrives after the next choice doesn't show over it", async () => {
    servers.answer("accounts:preferences", { appearance: "dark" });
    servers.reply("accounts:setPreferences", unanswered("accounts:setPreferences"));
    const app = await openPreferences();
    await app.press("Light");
    const retry = holdSave(async () => ({}));
    await app.press("System");
    await push(app, { appearance: "light" });
    expect(app.texts()).toContain("✓ System");
    retry.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ System");
    await push(app, { appearance: "system" });
    expect(app.texts()).toContain("✓ System");
    await app.close();
  });

  const firstSaves = [
    { outcome: "is answered", reply: async () => ({}) },
    { outcome: "isn't answered", reply: unanswered("accounts:setPreferences") },
  ];
  test.each(firstSaves)("choices made while a save is under way go together after it $outcome, each as it was last chosen", async ({ reply }) => {
    servers.answer("accounts:preferences", { appearance: "dark", tabStyle: "flat" });
    const first = holdSave(reply);
    const app = await openPreferences();
    for (const name of ["Light", "Boxed", "Dark", "System"]) await app.press(name);
    expect(servers.callsOf("accounts:setPreferences")).toEqual([{ sessionToken: TOKEN, appearance: "light" }]);
    await push(app, { appearance: "light", tabStyle: "flat" });
    expect(app.texts()).toContain("✓ System");
    expect(app.texts()).toContain("✓ Boxed");

    const second = holdSave(async () => ({}));
    first.resolve();
    await app.settle();
    expect(servers.callsOf("accounts:setPreferences").slice(1)).toEqual([{ sessionToken: TOKEN, tabStyle: "boxed", appearance: "system" }]);
    expect(app.texts()).toContain("✓ System");
    expect(app.texts()).toContain("✓ Boxed");
    second.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ System");
    expect(app.texts()).toContain("✓ Boxed");
    await app.close();
  });

  test("a late answer to a save doesn't hide what another device chose since", async () => {
    servers.answer("accounts:preferences", { appearance: "dark" });
    const save = holdSave(async () => ({}));
    const app = await openPreferences();
    await app.press("Light");
    await push(app, { appearance: "light" });
    await push(app, { appearance: "system" });
    save.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ System");
    await app.close();
  });

  test.each(firstSaves)("an earlier session's save that $outcome only later changes nothing for the next one", async ({ reply }) => {
    servers.answerWith("accounts:preferences", ({ sessionToken }) => (sessionToken === TOKEN ? { appearance: "dark" } : { appearance: "system" }));
    servers.reply("sessions:signOut", async () => ABSENT);
    servers.reply("auth:signInOptions", async () => ({ options: { challenge: "c1" } }));
    servers.reply("auth:signIn", async () => ({ sessionToken: "opened", expiresAt: NOW + DAY, username: "amber-river-stone" }));
    const earlier = holdSave(reply);
    const app = await openPreferences();
    await app.press("Light");
    await app.press("Bloom");
    await app.press("Sessions");
    await app.press("Log out");
    await app.press("Sign in");
    await app.press("Preferences");
    for (const shown of ["✓ System", "✓ Ink", "✓ Flat"]) expect(app.texts()).toContain(shown);

    const next = holdSave(async () => ({}));
    await app.press("Boxed");
    earlier.resolve();
    await app.settle();
    for (const shown of ["✓ System", "✓ Ink", "✓ Boxed"]) expect(app.texts()).toContain(shown);
    expect(app.texts()).not.toContain(MAYBE_SAVED);
    next.resolve();
    await app.settle();
    expect(app.texts()).toContain("✓ Boxed");
    expect(servers.callsOf("accounts:setPreferences")).toEqual([
      { sessionToken: TOKEN, appearance: "light" },
      { sessionToken: "opened", tabStyle: "boxed" },
    ]);
    await app.close();
  });

  test("a choice the server refuses because the session ended signs the app out", async () => {
    servers.reply("accounts:setPreferences", refusing("The session token opens no live session. Sign in again."));
    const app = await openApp();
    await app.press("Preferences");
    await app.press("Light");
    expect(app.texts()).toContain("Create an account");
    expect(keystore.size).toBe(0);
    await app.close();
  });

  test("what an old version kept isn't given to an account that signed out while it was read", async () => {
    keystore.set("jive.appearance", "dark");
    const reading = Promise.withResolvers<void>();
    slowKeys.set("jive.theme", reading.promise);
    servers.reply("accounts:setPreferences", async () => ({}));
    servers.reply("sessions:signOut", async () => ABSENT);
    const app = await openApp();
    await app.press("Log out");
    reading.resolve();
    await app.settle();
    expect(servers.callsOf("accounts:setPreferences")).toEqual([]);
    expect(Object.fromEntries(keystore)).toEqual({ "jive.appearance": "dark" });
    await app.close();
  });

  test("starts from the defaults when nothing was chosen", async () => {
    const app = await openApp();
    await walk(app, [["the defaults", () => app.press("Preferences")]]);
  });

  test("moves what an old version kept on the phone to the account, once", async () => {
    keystore.set("jive.appearance", "dark");
    keystore.set("jive.theme", "no-such-theme");
    keystore.set("jive.tabStyle", "boxed");
    servers.answer("accounts:preferences", { tabStyle: "flat" });
    servers.reply("accounts:setPreferences", async () => ({}));
    const app = await openApp();
    expect(servers.callsOf("accounts:setPreferences")).toEqual([{ sessionToken: TOKEN, appearance: "dark" }]);
    expect([...keystore.keys()].filter((key) => !key.startsWith("jive.session") && key !== "jive.device.secret")).toEqual([]);
    await app.close();
  });
});

describe("Profile", () => {
  test("changes the username and the Git identity", async () => {
    servers.answer("accounts:gitIdentity", { gitUsername: "amber", gitEmail: ABSENT });
    servers.reply("accounts:setUsername", refusing("That username is taken."));
    servers.reply("accounts:setGitIdentity", refusing("Enter a valid Git email address."));
    const app = await openApp();
    await walk(app, [
      ["the profile", () => app.press("Profile")],
      ["changing the username", () => app.press("Change username")],
      ["a new username", () => app.type("New username", "cedar")],
      ["a username that is taken", () => app.press("Save")],
      ["the username kept", () => app.press("Cancel")],
      ["changing the Git identity", () => app.press("Change")],
      ["a new email", () => app.type("Git email", "me@example")],
      ["the Git username cleared", () => app.press("Clear Git username")],
      ["an email that is refused", () => app.press("Save")],
      [
        "the Git identity saved",
        async () => {
          servers.reply("accounts:setGitIdentity", async () => ABSENT);
          await app.press("Save");
        },
      ],
    ]);
    expect(servers.callsOf("accounts:setUsername")).toEqual([{ sessionToken: TOKEN, username: "cedar" }]);
    const saved = { sessionToken: TOKEN, gitUsername: ABSENT, gitEmail: "me@example" };
    expect(servers.callsOf("accounts:setGitIdentity")).toEqual([saved, saved]);
  });

  test("sends only what changed, and nothing when nothing did", async () => {
    servers.answer("accounts:gitIdentity", { gitUsername: ABSENT, gitEmail: "me@example.com" });
    servers.reply("accounts:setGitIdentity", async () => ABSENT);
    const app = await openApp();
    await app.press("Profile");
    await app.press("Change");
    await app.press("Save");
    expect(servers.callsOf("accounts:setGitIdentity")).toEqual([]);
    await app.press("Change");
    await app.type("Git username", "amber");
    await app.press("Save");
    expect(servers.callsOf("accounts:setGitIdentity")).toEqual([{ sessionToken: TOKEN, gitUsername: "amber" }]);
    await app.close();
  });
});

describe("a program's request to sign in", () => {
  const REQUEST = {
    status: "pending",
    requestedAt: NOW - 60_000,
    callers: [{ programs: ["launchd", "jive login"] }],
    jiveVersion: "0.30.0",
    ipAddress: "203.0.113.9",
    location: { city: "Toronto", countryCode: "CA", latitude: 1, longitude: 2 },
    machine: { name: "Work laptop", osName: "macOS", keyName: "plain-copper-lantern", keyStorage: "enclave", trusted: false },
  };
  const LINK = "https://jive.sh/login?request=k57abc";
  const answerApproval = () => {
    servers.reply("signInRequests:approveOptions", async () => ({ options: { challenge: "c1" } }));
    servers.reply("signInRequests:approve", async () => ABSENT);
  };
  const openLink = (url: string) => {
    arrival.maybeUrl = Option.some(url);
  };
  const tapNotification = () => {
    arrival.maybeResponse = Option.some({ notification: { request: { content: { data: { kind: "signInRequest", requestId: "k57abc" } } } } });
  };

  test("opened from its link waits for the person's tap", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    openLink(LINK);
    const app = await openApp();
    await walk(app, [
      ["the request", nothing],
      ["its machine ticked as trusted", () => app.tick("Trust this machine")],
    ]);
    expect(servers.callsOf("signInRequests:approve")).toEqual([]);
  });

  test("sends the machine's trust, under the name it was given, once it is ticked", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    openLink(LINK);
    const app = await openApp();
    await app.tick("Trust this machine");
    await app.press("Approve");
    expect(servers.callsOf("signInRequests:approve")).toEqual([
      { sessionToken: TOKEN, requestId: "k57abc", challenge: "c1", response: { id: "used" }, trustedMachineName: "Work laptop" },
    ]);
    await app.close();
  });

  test("approves with this device's passkey, and trusts nothing by itself", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    openLink(LINK);
    const app = await openApp();
    await app.press("Approve");
    expect(servers.callsOf("signInRequests:approve")).toEqual([{ sessionToken: TOKEN, requestId: "k57abc", challenge: "c1", response: { id: "used" } }]);
    expect(app.texts()).toContain("Sessions");
    await app.close();
  });

  test("holds off an update while it is read and while its passkey prompt is open, until it is approved", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    const prompt = Promise.withResolvers<Option.Option<object>>();
    passkeyPrompts.use = () => prompt.promise;
    openLink(LINK);
    const app = await openApp();
    expect(holds.getHolding()).toEqual(["approval"]);
    await app.press("Approve");
    expect(holds.getHolding()).toEqual(["passkey", "approval"]);
    prompt.resolve(Option.some({ id: "used" }));
    await app.settle();
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });

  test("approves by itself only when its notification was tapped, once, and never trusts the machine", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    tapNotification();
    const app = await openApp();
    expect(servers.callsOf("signInRequests:approve")).toEqual([{ sessionToken: TOKEN, requestId: "k57abc", challenge: "c1", response: { id: "used" } }]);
    await app.close();
  });

  test("a tapped notification whose prompt is closed asks no second time", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    tapNotification();
    let prompts = 0;
    passkeyPrompts.use = async () => {
      prompts++;
      throw new Error("UserCancelled");
    };
    const app = await openApp();
    await walk(app, [["the buttons again", nothing]]);
    expect(prompts).toBe(1);
    expect(servers.callsOf("signInRequests:approve")).toEqual([]);
  });

  test("a tapped notification approves nothing on a device that is no session admin", async () => {
    servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: [{ ...PHONE, sessionAdmin: false }] });
    servers.answer("signInRequests:describe", REQUEST);
    answerApproval();
    tapNotification();
    const app = await openApp();
    await walk(app, [["session admin required", nothing]]);
    expect(servers.callsOf("signInRequests:approve")).toEqual([]);
  });

  test("can be refused", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    openLink(LINK);
    servers.reply("signInRequests:refuse", refusing("Only a session admin can do that."));
    const app = await openApp();
    await walk(app, [
      ["not refused", () => app.press("Refuse")],
      [
        "refused",
        async () => {
          servers.reply("signInRequests:refuse", async () => ABSENT);
          await app.press("Refuse");
        },
      ],
    ]);
  });

  test("with its link's secret signs in here and approves it, signed out", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    servers.reply("auth:signInOptions", async () => ({ options: { challenge: "c1" } }));
    servers.reply("auth:signIn", async () => ({ sessionToken: "opened", expiresAt: NOW + DAY, username: "amber-river-stone" }));
    openLink(LINK + "&approval=fixture-secret");
    const app = await openApp({ signedIn: false });
    await walk(app, [
      ["the request, signed out", nothing],
      ["signed in", () => app.press("Approve")],
    ]);
    expect(servers.callsOf("auth:signIn")).toEqual([
      { challenge: "c1", response: { id: "used" }, signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret" },
    ]);
  });

  test("without that secret can't be approved signed out", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    openLink(LINK);
    const app = await openApp({ signedIn: false });
    await walk(app, [["sign in required", nothing]]);
  });

  /** What the server keeps of that request once it expired. */
  const EXPIRED = {
    requestedAt: REQUEST.requestedAt,
    callers: REQUEST.callers,
    jiveVersion: REQUEST.jiveVersion,
    ipAddress: REQUEST.ipAddress,
    location: REQUEST.location,
    machine: { name: "Work laptop", keyName: "plain-copper-lantern", trusted: false },
  };
  const DETAILS = [
    "0.30.0",
    "Work laptop · key plain-copper-lantern",
    "⚠ Not trusted",
    "Toronto, CA",
    "203.0.113.9",
    "Nov 30, 11:59 AM",
    "launchd › jive login",
  ];
  const EXPIRED_HEADING = "Sign-In Request Expired";
  const CANNOT_BE_APPROVED =
    "This sign-in request can’t be approved. It has expired or was already completed. Start a new sign-in from the other device to get a fresh link.";
  /** Everything a page offers to do with a request. */
  const ACTIONS = ["Approve", "Refuse", "Trust this machine"];
  const expectNoActions = (app: DrawnApp) => {
    for (const action of ACTIONS) expect([...app.pressable(), ...app.texts()]).not.toContain(action);
  };
  const expectShown = (app: DrawnApp, texts: ReadonlyArray<string>) => {
    for (const text of texts) expect(app.texts()).toContain(text);
  };
  /** Opens the app on a request that is gone, and waits for what else the page asks. */
  const openOnGone = async (session: { readonly signedIn: boolean } = { signedIn: true }) => {
    servers.answer("signInRequests:describe", ABSENT);
    const app = await openApp(session);
    await app.settle();
    return app;
  };

  test.each([
    { name: "its link", arrive: () => openLink(LINK) },
    { name: "its link with its secret", arrive: () => openLink(LINK + "&approval=fixture-secret") },
    { name: "its notification", arrive: tapNotification },
  ])("that expired says so with its details, and offers nothing to do with it, from $name", async ({ arrive }) => {
    servers.answer("signInRequests:describeExpired", EXPIRED);
    answerApproval();
    arrive();
    const app = await openOnGone();
    expectShown(app, [EXPIRED_HEADING, ...DETAILS, "Start a new sign-in from the other device to get a fresh link."]);
    expect(app.texts()).not.toContain("Approve Sign-In?");
    expectNoActions(app);
    expect(servers.asked).toContainEqual({ name: "signInRequests:describeExpired", args: { sessionToken: TOKEN, requestId: "k57abc" } });
    expect(servers.callsOf("signInRequests:approve")).toEqual([]);
    await app.close();
  });

  test("that expires while its page is open keeps its details and loses its buttons", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    openLink(LINK);
    const app = await openApp();
    expect(app.pressable()).toContain("Approve");
    expectShown(app, DETAILS);
    servers.answer("signInRequests:describeExpired", EXPIRED);
    servers.answer("signInRequests:describe", ABSENT);
    await app.settle();
    expectShown(app, [EXPIRED_HEADING, ...DETAILS]);
    expectNoActions(app);
    await app.close();
  });

  test("that expires while the passkey prompt is open shows as expired, not its buttons again", async () => {
    servers.answer("signInRequests:describe", REQUEST);
    servers.reply("signInRequests:approveOptions", async () => {
      servers.answer("signInRequests:describeExpired", EXPIRED);
      servers.answer("signInRequests:describe", ABSENT);
      return await refusing("This sign-in request has expired or was already used. Start again from the program that opened it.")();
    });
    openLink(LINK);
    const app = await openApp();
    await app.press("Approve");
    await app.settle();
    expectShown(app, [EXPIRED_HEADING, ...DETAILS]);
    expectNoActions(app);
    await app.close();
  });

  test("from an old version, which names no machine, says so once expired", async () => {
    servers.answer("signInRequests:describeExpired", { requestedAt: NOW, callers: [], jiveVersion: "0.12 or older", unidentifiedMachine: {} });
    openLink(LINK);
    const app = await openOnGone();
    expectShown(app, [EXPIRED_HEADING, "0.12 or older", "⚠ unknown", "⚠ Not trusted"]);
    await app.close();
  });

  test.each([
    { name: "the server says nothing of", play: () => servers.answer("signInRequests:describeExpired", ABSENT) },
    {
      name: "an older server can't describe",
      play: () => servers.fail("signInRequests:describeExpired", new Error("Could not find public function for 'signInRequests:describeExpired'.")),
    },
  ])("that is gone and $name only can't be approved", async ({ play }) => {
    play();
    openLink(LINK);
    const app = await openOnGone();
    expect(app.texts()).toContain(CANNOT_BE_APPROVED);
    expect(app.texts()).not.toContain(EXPIRED_HEADING);
    expectNoActions(app);
    await app.close();
  });

  test("that is gone asks for no details signed out", async () => {
    openLink(LINK + "&approval=fixture-secret");
    const app = await openOnGone({ signedIn: false });
    expect(app.texts()).toContain(CANNOT_BE_APPROVED);
    expect(servers.asked.map(({ name }) => name)).not.toContain("signInRequests:describeExpired");
    expectNoActions(app);
    await app.close();
  });

  test.each([
    { name: "one that is gone", answer: ABSENT },
    { name: "one that was approved", answer: { ...REQUEST, status: "approved" } },
    { name: "one from an old version, which names no machine", answer: { status: "pending", requestedAt: NOW, callers: [], unidentifiedMachine: {} } },
    { name: "one from a trusted machine", answer: { ...REQUEST, machine: { ...REQUEST.machine, trusted: true } } },
  ])("$name", async ({ name, answer }) => {
    servers.answer("signInRequests:describe", answer);
    servers.answer("signInRequests:describeExpired", ABSENT);
    openLink(LINK);
    const app = await openApp();
    await app.settle();
    await walk(app, [[name, nothing]]);
  });

  test("that can't be read says so", async () => {
    servers.fail("signInRequests:describe", new TypeError("Network request failed"));
    openLink(LINK);
    const app = await openApp();
    await walk(app, [["out of reach", nothing]]);
  });
});

describe("adding this phone", () => {
  const LINK = "https://jive.sh/add-phone?request=k57abc&claim=fixture-claim";

  test("claims the session and makes a passkey", async () => {
    servers.reply("signInRequests:claim", async () => ({ status: "pending" }));
    arrival.maybeUrl = Option.some(LINK);
    const app = await openApp({ signedIn: false });
    await walk(app, [
      ["not approved yet", nothing],
      [
        "no passkey",
        async () => {
          servers.reply("signInRequests:claim", async () => ({ status: "approved", sessionToken: "claimed", expiresAt: NOW + DAY }));
          servers.reply("auth:addPasskeyOptions", refusing("Adding a passkey takes one this account already has."));
          await app.press("Try again");
        },
      ],
      ["done", () => app.press("Done")],
    ]);
    expect(servers.callsOf("signInRequests:claim")).toEqual([
      { requestId: "k57abc", claimSecret: "fixture-claim" },
      { requestId: "k57abc", claimSecret: "fixture-claim" },
    ]);
  });

  test("is done and holds off no update, also when the account's name can't be read", async () => {
    servers.reply("signInRequests:claim", async () => ({ status: "approved", sessionToken: "claimed", expiresAt: NOW + DAY }));
    servers.reply("auth:addPasskeyOptions", refusing("Adding a passkey takes one this account already has."));
    servers.fail("accounts:me", new TypeError("Network request failed"));
    arrival.maybeUrl = Option.some(LINK);
    const app = await openApp({ signedIn: false });
    await app.settle();
    expect(app.pressable()).toContain("Done");
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });
});
