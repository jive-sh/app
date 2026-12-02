import { expect, test } from "bun:test";
import { crashEvidence } from "./crashAttribution";

const pkg = "sh.jive.app";
const line = (pid: number, text: string) => "12-01 00:47:41.256 " + pid + " 3698 E AndroidRuntime: " + text;
const tool = line(3672, "Calling main entry com.android.commands.uiautomator.Launcher");
const fatal = line(3672, "FATAL EXCEPTION: UiAutomation");
const report = (...lines: string[]) => crashEvidence(lines.join("\n"), pkg);

test("only identified tooling in this log window is exempt", () => {
  expect(report(tool, fatal)[0]?.attribution).toBe("tooling");
  expect(report(fatal)[0]?.fails).toBe(true);
  expect(report(fatal, tool)[0]?.fails).toBe(true);
});

test.each([pkg, pkg + ":remote"])("a crash in %s overrides the former tooling PID", (process) => {
  const metadata = line(3672, "Process: " + process + ", PID: 3672");
  expect(report(tool, fatal, metadata)[0]).toMatchObject({ attribution: "application", process, fails: true });
  const start = line(583, "Start proc 3672:" + process + "/u0a209 for service");
  expect(report(tool, start, fatal)[0]).toMatchObject({ attribution: "application", process, fails: true });
});

test("death and runtime initialization invalidate a previous tooling lifetime", () => {
  for (const event of [line(583, "Process com.android.commands.uiautomator.Launcher (pid 3672) has died"), line(3672, ">>>>>> START com.android.internal.os.RuntimeInit uid 10209 <<<<<<")]) {
    expect(report(tool, event, fatal)[0]).toMatchObject({ attribution: "unknown", fails: true });
  }
});

test("later tooling PID reuse never hides an earlier application crash", () => {
  expect(report(line(583, "Start proc 3672:sh.jive.app/u0a209 for activity"), fatal, tool)[0]).toMatchObject({ attribution: "application", fails: true });
});

test.each(["FATAL EXCEPTION: main", "Fatal signal 11", "E ReactNativeJS: Error", "JavascriptException", "UnsatisfiedLinkError", "Invariant Violation"])("application error %s fails", (error) => {
  expect(report(line(583, "Start proc 3543:sh.jive.app:remote/u0a209 for service"), line(3543, error))[0]).toMatchObject({ attribution: "application", fails: true });
});

test("native tombstone explicitly naming the app fails even from debuggerd", () => {
  expect(report(tool, line(3672, "Fatal signal 11 >>> sh.jive.app <<<"))[0]).toMatchObject({ attribution: "application", fails: true });
});
