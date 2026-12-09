import { expect, test } from "bun:test";
import { recoverableNativeFrames, scriptFrames } from "./report";

test("crash stacks keep useful frames and drop error messages and URL data", () => {
  expect(scriptFrames([
    "Error: token from a failed request",
    "    at renderWorkflow (address at index.android.bundle:1:81062)",
    "    at WorkflowList (https://example.invalid/private-path/index.js:3:29)",
    "    at EventHandler (native)",
  ].join("\n"))).toEqual([
    "renderWorkflow (index.android.bundle:1:81062)",
    "WorkflowList (index.js:3:29)",
  ]);
});

test("Expo recovery reports only bounded Java stack frames", () => {
  const frame = "com.facebook.react.modules.core.ExceptionsManagerModule.reportException(ExceptionsManagerModule.kt:81)";
  expect(recoverableNativeFrames(["AuthToken: private", ...Array<string>(20).fill(frame)])).toEqual(Array<string>(12).fill(frame));
});
