import { expect, test } from "bun:test";
import { Option } from "effect";
import { getNewerBuild, isNewerRuntime } from "./newerBuild";

const links = (android: object) => ({ android });
const build = { buildId: "b", runtimeVersion: "0.7.0", artifactUrl: "https://expo.dev/artifacts/eas/b.apk" };

test.each([
  { name: "a higher minor", offered: "0.7.0", running: "0.5.0", newer: true },
  { name: "a higher major", offered: "1.0.0", running: "0.9.9", newer: true },
  { name: "a longer version", offered: "0.5.0.1", running: "0.5.0", newer: true },
  { name: "the same", offered: "0.5.0", running: "0.5.0", newer: false },
  { name: "an older one", offered: "0.5.0", running: "0.7.0", newer: false },
  { name: "10 against 9, by number", offered: "0.10.0", running: "0.9.0", newer: true },
  { name: "an unreadable one", offered: "next", running: "0.5.0", newer: false },
  { name: "an unknown running one", offered: "0.7.0", running: "unknown", newer: false },
])("$name", ({ offered, running, newer }) => {
  expect(isNewerRuntime({ offered, running })).toBe(newer);
});

test("names the build when it runs a newer runtime and names its APK", () => {
  expect(getNewerBuild({ installLinks: links(build), runningRuntime: "0.5.0" })).toEqual(Option.some(build));
});

test("names nothing for the same runtime, a file from before the fields existed, or no Android build", () => {
  expect(Option.isNone(getNewerBuild({ installLinks: links(build), runningRuntime: "0.7.0" }))).toBe(true);
  expect(Option.isNone(getNewerBuild({ installLinks: links({ buildId: "b", url: "u" }), runningRuntime: "0.5.0" }))).toBe(true);
  expect(Option.isNone(getNewerBuild({ installLinks: {}, runningRuntime: "0.5.0" }))).toBe(true);
  expect(Option.isNone(getNewerBuild({ installLinks: "<html>", runningRuntime: "0.5.0" }))).toBe(true);
});
