import { beforeEach, describe, expect, mock, test } from "bun:test";
import { Option } from "effect";
import { notifications, resetPhone } from "../testDoubles/phone";

/** When this phone's push token leaves Expo, only once the person let the app notify, and the channel its pushes need. */

const extra: { eas: { projectId: unknown } } = { eas: { projectId: "fixture" } };
await mock.module("expo-constants", () => ({ default: { expoConfig: { extra } } }));
const { phoneApproval: phone } = await import("./index");
const { phoneApproval: browser } = await import("./index.web");

beforeEach(() => {
  resetPhone();
  extra.eas.projectId = "fixture";
});

const asked = (approval: typeof phone) => approval.askForPushToken();
const kept = (approval: typeof phone) => approval.getPushTokenIfAllowed();

describe("a phone", () => {
  test("gives its token once it may notify", async () => {
    notifications.granted = true;
    expect([await asked(phone), await kept(phone)]).toEqual([Option.some(notifications.token), Option.some(notifications.token)]);
  });

  test("gives none when the person refused", async () => {
    expect([await asked(phone), await kept(phone)]).toEqual([Option.none(), Option.none()]);
  });

  test("that couldn't make the channel for sign-in requests keeps its token, and makes the channel the next time it is asked", async () => {
    Object.assign(notifications, { granted: true, makesChannels: false });
    expect(await kept(phone)).toEqual(Option.some(notifications.token));
    expect([...notifications.channels]).toEqual([]);
    notifications.makesChannels = true;
    expect(await kept(phone)).toEqual(Option.some(notifications.token));
    expect([...notifications.channels]).toEqual(["sign-in-requests"]);
  });

  test("whose build names no project fails, and never reads as a refusal", async () => {
    notifications.granted = true;
    extra.eas.projectId = 5;
    await expect(phone.askForPushToken()).rejects.toThrow("This build carries no EAS project id");
    await expect(phone.getPushTokenIfAllowed()).rejects.toThrow("This build carries no EAS project id");
  });
});

test("a browser has none", async () => {
  expect([await asked(browser), await kept(browser)]).toEqual([Option.none(), Option.none()]);
  expect([phone.supported, browser.supported]).toEqual([true, false]);
});
