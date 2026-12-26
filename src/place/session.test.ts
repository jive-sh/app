import { expect, test } from "bun:test";
import "../testDoubles/phone";

const { forgetCachesIfSignedOut, endSession, rememberSession, runForSession } = await import("../sessionState");
const { readLastPlace, saveLastPlace } = await import("./storage");

test("session changes erase saved navigation and exclude late writes from the old session", async () => {
  await rememberSession("first", 1);
  await runForSession({ token: "first", run: () => saveLastPlace("first page") });
  await rememberSession("first", 2);
  expect(await readLastPlace()).toBe("first page");

  await rememberSession("second", 3);
  expect(await readLastPlace()).toBeNull();
  await runForSession({ token: "second", run: () => saveLastPlace("second page") });
  await runForSession({ token: "first", run: () => saveLastPlace("late page") });
  await endSession("first");
  expect(await readLastPlace()).toBe("second page");

  await endSession("second");
  await runForSession({ token: "second", run: () => saveLastPlace("late page") });
  expect(await readLastPlace()).toBeNull();
  await saveLastPlace("left behind");
  await forgetCachesIfSignedOut();
  expect(await readLastPlace()).toBeNull();
});
