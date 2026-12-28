import { describe, expect, test } from "bun:test";
import { Array as Arr, Option } from "effect";
import { createAdbClient, isTransientTransportError, type AdbOutput, type AdbRunner } from "./adb";

const encoder = new TextEncoder();
const ok = (stdout = ""): AdbOutput => ({ stdout: encoder.encode(stdout), stderr: "", code: 0 });
const fail = (stderr: string, code = 1): AdbOutput => ({ stdout: new Uint8Array(), stderr, code });
const argAt = (args: ReadonlyArray<string>, index: number, value: string): boolean => Option.contains(Arr.get(args, index), value);

describe("isTransientTransportError", () => {
  test("recognizes transient host-to-emulator ADB transport drops", () => {
    expect(isTransientTransportError("adb: device offline\n")).toBe(true);
    expect(isTransientTransportError("adb: device 'emulator-5554' not found\n")).toBe(true);
    expect(isTransientTransportError("adb: error: closed\n")).toBe(true);
    expect(isTransientTransportError("adb: protocol fault (couldn't read status): Connection reset by peer")).toBe(true);
  });

  test("ignores guest command failures", () => {
    expect(isTransientTransportError("rm: /sdcard/missing: No such file or directory")).toBe(false);
    expect(isTransientTransportError("")).toBe(false);
  });
});

describe("createAdbClient", () => {
  test("recovers from device offline, restores active reverse and forward bindings, and retries", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const written = new Map<string, string>();
    let rmCalls = 0;

    const run: AdbRunner = async ({ args }) => {
      calls.push(args);
      if (argAt(args, 0, "shell") && argAt(args, 1, "rm")) {
        rmCalls++;
        return rmCalls === 1 ? fail("adb: device offline\n") : ok();
      }
      if (argAt(args, 0, "get-state")) return ok("device\n");
      if (argAt(args, 0, "devices")) return ok("List of devices attached\nemulator-5554\toffline\n");
      return ok();
    };

    const client = createAdbClient(
      { timeoutSeconds: 60, diagnosticsPath: ".e2e/test-adb-diagnostics.log" },
      {
        run,
        sleep: async () => {},
        log: () => {},
        writeFile: async (path, content) => {
          written.set(path, content);
        },
      },
    );

    await client.reverse("tcp:8765", "tcp:8765");
    await client.forward("tcp:9222", "localabstract:webview_devtools_remote_7125");
    // Repeated forward for the same endpoint is cached and must not spawn adb again.
    await client.forward("tcp:9222", "localabstract:webview_devtools_remote_7125");

    expect(calls).toEqual([
      ["reverse", "tcp:8765", "tcp:8765"],
      ["forward", "tcp:9222", "localabstract:webview_devtools_remote_7125"],
    ]);

    await client.shell("rm", "-f", "/sdcard/workflow-fixture.xml");

    expect(rmCalls).toBe(2);
    expect(calls).toContainEqual(["wait-for-device"]);
    expect(calls.filter((args) => argAt(args, 0, "reverse") && argAt(args, 1, "tcp:8765"))).toHaveLength(2);
    expect(calls.filter((args) => argAt(args, 0, "forward") && argAt(args, 1, "tcp:9222"))).toHaveLength(2);
    expect(Option.getOrElse(Option.fromUndefinedOr(written.get(".e2e/test-adb-diagnostics.log")), () => "")).toContain(
      "restored 1 reverse and 1 forward binding(s)",
    );
  });

  test("does not restore a reverse binding that was intentionally removed before an offline drop", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    let failedOnce = false;

    const run: AdbRunner = async ({ args }) => {
      calls.push(args);
      if (argAt(args, 0, "shell") && argAt(args, 1, "dumpsys") && !failedOnce) {
        failedOnce = true;
        return fail("adb: device offline\n");
      }
      if (argAt(args, 0, "get-state")) return ok("device\n");
      return ok();
    };

    const client = createAdbClient(
      { timeoutSeconds: 60, diagnosticsPath: ".e2e/test-adb-diagnostics.log" },
      {
        run,
        sleep: async () => {},
        log: () => {},
        writeFile: async () => {},
      },
    );

    await client.reverse("tcp:8765", "tcp:8765");
    await client.removeReverse("tcp:8765");
    await client.shell("dumpsys", "window", "displays");

    expect(calls.filter((args) => argAt(args, 0, "reverse") && argAt(args, 1, "tcp:8765"))).toHaveLength(1);
  });

  test("does not retry non-transport guest command errors", async () => {
    let attempts = 0;
    const client = createAdbClient(
      { timeoutSeconds: 60, diagnosticsPath: ".e2e/test-adb-diagnostics.log" },
      {
        run: async () => {
          attempts++;
          return fail("locksettings error", 255);
        },
        sleep: async () => {},
        log: () => {},
        writeFile: async () => {},
      },
    );

    await expect(client.shell("locksettings", "clear", "--old", "1234")).rejects.toThrow("exited 255");
    expect(attempts).toBe(1);
  });
});
