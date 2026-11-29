import { describe, expect, test } from "bun:test";
import packageJson from "../../package.json";
import { RELEASE, runningVersionText } from "./interface";

describe("the version line", () => {
  test("names this package's release", () => {
    expect(RELEASE).toBe(packageJson.version);
  });

  test.each([
    { name: "the website", running: { release: "0.10.0" }, text: "Jive 0.10.0 · website" },
    {
      name: "the app running an update",
      running: { release: "0.10.0", app: { runtime: "0.5.0", update: { kind: "update" as const, updateId: "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", publishedAt: new Date(2026, 10, 29, 10, 41) } } },
      text: "Jive 0.10.0 · runtime 0.5.0 · update 0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b, published 29 Nov 2026, 10:41",
    },
    {
      name: "the app running its built-in code",
      running: { release: "0.9.0", app: { runtime: "0.5.0", update: { kind: "built-in" as const } } },
      text: "Jive 0.9.0 · runtime 0.5.0 · built-in, no update running",
    },
  ])("for $name", ({ running, text }) => {
    expect(runningVersionText(running)).toBe(text);
  });
});
