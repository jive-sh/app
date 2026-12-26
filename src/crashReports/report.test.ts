import { expect, test } from "bun:test";
import { recoverableNativeFrames, recoveryScriptFrames, scriptFrames } from "./report";

test("crash stacks keep useful frames and drop error messages and URL data", () => {
  expect(
    scriptFrames(
      [
        "Error: token from a failed request",
        "    at renderWorkflow (address at index.android.bundle:1:81062)",
        "    at WorkflowList (https://example.invalid/private-path/index.js:3:29)",
        "    at EventHandler (native)",
      ].join("\n"),
    ),
  ).toEqual(["renderWorkflow (index.android.bundle:1:81062)", "WorkflowList (index.js:3:29)"]);
});

test("Expo recovery reports only bounded Java stack frames", () => {
  const frame = "com.facebook.react.modules.core.ExceptionsManagerModule.reportException(ExceptionsManagerModule.kt:81)";
  expect(recoverableNativeFrames(["AuthToken: private", ...Array<string>(20).fill(frame)])).toEqual(Array<string>(12).fill(frame));
});

test("Hermes extensionless bytecode and React component frames retain usable locations", () => {
  expect(scriptFrames("    at useHook (address at /private/data/abc:1:145)\n    at WorkflowList")).toEqual([
    "useHook (index.android.bundle:1:145)",
    "WorkflowList",
  ]);
});

test("Expo recovery extracts RN's formatted JavaScript stack without its message", () => {
  expect(recoveryScriptFrames("ErrorRecovery: exception encountered: private error, stack:\nrender@1:429\nrun@seg-1_2.js:2:91\nprivate text")).toEqual([
    "render (index.android.bundle:1:429)",
    "run (seg-1_2.js:2:91)",
  ]);
});
