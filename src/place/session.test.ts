import { expect, mock, test } from "bun:test";

const keystore = new Map<string, string>();
await mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => keystore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { keystore.set(key, value); },
  deleteItemAsync: async (key: string) => { keystore.delete(key); },
}));
await mock.module("react-native-passkeys", () => ({}));

const { clearPreferencesIfSignedOut, endSession, rememberSession, withCurrentSession } = await import("../sessionState");
const { readLastPlace, saveLastPlace } = await import("./storage");

test("session changes erase saved navigation and exclude late writes from the old session", async () => {
  await rememberSession("first", 1);
  await withCurrentSession({ token: "first", run: () => saveLastPlace("first page") });
  await rememberSession("first", 2);
  expect(await readLastPlace()).toBe("first page");

  await rememberSession("second", 3);
  expect(await readLastPlace()).toBeNull();
  await withCurrentSession({ token: "second", run: () => saveLastPlace("second page") });
  await withCurrentSession({ token: "first", run: () => saveLastPlace("late page") });
  await endSession("first");
  expect(await readLastPlace()).toBe("second page");

  await endSession("second");
  await withCurrentSession({ token: "second", run: () => saveLastPlace("late page") });
  expect(await readLastPlace()).toBeNull();
  await saveLastPlace("left behind");
  await clearPreferencesIfSignedOut();
  expect(await readLastPlace()).toBeNull();
});
