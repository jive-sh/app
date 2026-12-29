import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import {
  formatWindowFocus,
  isCredentialSheetFocused,
  parseWindowFocus,
  pickSheetAction,
  takeCredentialSheet,
  waitForCredentialSheetFocus,
  type ShownElement,
} from "./credentialSheet";

const CHROME_SHEET: ReadonlyArray<ShownElement> = [
  { label: "Close sheet", x: 448, y: 593 },
  { label: "Google Password Manager", x: 448, y: 1335 },
  { label: "Use your saved passkey for http://localhost:8765/", x: 448, y: 1453 },
  { label: "localhost", x: 234, y: 1623 },
  { label: "Jive (jive-sh)", x: 246, y: 1655 },
  { label: "Sign-in options", x: 180, y: 1819 },
  { label: "Continue", x: 731, y: 1819 },
];

const BIOMETRIC_PROMPT: ReadonlyArray<ShownElement> = [
  { label: "Sign in with a passkey", x: 448, y: 700 },
  { label: "localhost", x: 448, y: 780 },
];

describe("parseWindowFocus", () => {
  test("extracts CredentialSelectorActivity focus from dumpsys window displays", () => {
    const dump = [
      "WINDOW MANAGER DISPLAY CONTENTS (dumpsys window displays)",
      "  mLayoutSeq=581",
      "  mCurrentFocus=Window{3fd8fc6 u0 com.android.credentialmanager/com.android.credentialmanager.CredentialSelectorActivity}",
      "  mFocusedApp=ActivityRecord{9e0fe97 u0 com.android.credentialmanager/.CredentialSelectorActivity t61}",
    ].join("\n");

    const focus = parseWindowFocus(dump);
    expect(isCredentialSheetFocused(focus)).toBe(true);
    expect(formatWindowFocus(focus)).toContain("CredentialSelectorActivity");
  });

  test("treats Chrome focus and null focus as unfocused for the credential sheet", () => {
    const chromeDump = [
      "  mCurrentFocus=Window{adb1846 u0 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity}",
      "  mFocusedApp=ActivityRecord{efc3eae u0 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity t59}",
    ].join("\n");
    expect(isCredentialSheetFocused(parseWindowFocus(chromeDump))).toBe(false);

    const nullDump = "  mCurrentFocus=null\n  mFocusedApp=null\n";
    const parsedNull = parseWindowFocus(nullDump);
    expect(Option.isNone(parsedNull.maybeCurrentFocus)).toBe(true);
    expect(isCredentialSheetFocused(parsedNull)).toBe(false);
  });
});

describe("pickSheetAction", () => {
  test("prefers Continue over Jive offer entry when both are visible", () => {
    const maybeAction = pickSheetAction(CHROME_SHEET);
    expect(Option.isSome(maybeAction)).toBe(true);
    if (Option.isSome(maybeAction)) {
      expect(maybeAction.value.label).toBe("Continue");
      expect(maybeAction.value.x).toBe(731);
      expect(maybeAction.value.y).toBe(1819);
    }
  });

  test("falls back to Jive offer entry when no action button is shown", () => {
    const offersOnly = CHROME_SHEET.filter(({ label }) => label !== "Continue");
    const maybeAction = pickSheetAction(offersOnly);
    expect(Option.isSome(maybeAction)).toBe(true);
    if (Option.isSome(maybeAction)) {
      expect(maybeAction.value.label).toBe("Jive (jive-sh)");
    }
  });
});

describe("waitForCredentialSheetFocus", () => {
  test("waits until CredentialSelectorActivity holds mCurrentFocus and then settles before returning", async () => {
    const sleeps: Array<number> = [];
    let reads = 0;
    let clock = 0;

    const result = await waitForCredentialSheetFocus({
      readDisplays: async () => {
        reads++;
        if (reads < 3) {
          return "  mCurrentFocus=Window{adb1846 u0 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity}";
        }
        return "  mCurrentFocus=Window{3fd8fc6 u0 com.android.credentialmanager/com.android.credentialmanager.CredentialSelectorActivity}";
      },
      isAnswered: () => false,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      timeoutMs: 4000,
      pollMs: 200,
      settleMs: 700,
    });

    expect(result.focused).toBe(true);
    expect(reads).toBe(3);
    expect(sleeps).toEqual([200, 200, 700]);
  });

  test("returns unfocused without settling when the sheet never gains focus before timeout", async () => {
    let clock = 0;
    const sleeps: Array<number> = [];

    const result = await waitForCredentialSheetFocus({
      readDisplays: async () => "  mCurrentFocus=Window{adb1846 u0 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity}",
      isAnswered: () => false,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      timeoutMs: 600,
      pollMs: 200,
      settleMs: 700,
    });

    expect(result.focused).toBe(false);
    expect(sleeps).toEqual([200, 200, 200]);
  });
});

describe("takeCredentialSheet", () => {
  test("detects a stalled unfocused sheet after repeated identical unresponsive taps with no server activity", async () => {
    const pressed: Array<string> = [];

    const result = await takeCredentialSheet({
      onScreen: async () => CHROME_SHEET,
      press: async ({ label }) => {
        pressed.push(label);
      },
      isAnswered: () => false,
      hasServerActivity: () => false,
      sleep: async () => {},
      maxLooks: 20,
      maxIdenticalTaps: 4,
      pollMs: 0,
    });

    expect(result.outcome).toBe("stalled");
    expect(result.taps).toBe(4);
    expect(pressed).toEqual(["Continue", "Continue", "Continue", "Continue"]);
  });

  test("progresses immediately when tapping Continue opens Android's prompt", async () => {
    let reads = 0;
    const pressed: Array<string> = [];

    const result = await takeCredentialSheet({
      onScreen: async () => {
        reads++;
        return reads === 1 ? CHROME_SHEET : BIOMETRIC_PROMPT;
      },
      press: async ({ label }) => {
        pressed.push(label);
      },
      isAnswered: () => false,
      hasServerActivity: () => false,
      sleep: async () => {},
      maxLooks: 20,
      maxIdenticalTaps: 4,
      pollMs: 0,
    });

    expect(result.outcome).toBe("progressed");
    expect(result.taps).toBe(1);
    expect(pressed).toEqual(["Continue"]);
  });

  test("does not report a stall when the sheet dismisses without opening a prompt (real provider failure)", async () => {
    let reads = 0;
    const chromePage: ReadonlyArray<ShownElement> = [{ label: "Passkey website", x: 448, y: 100 }];

    const result = await takeCredentialSheet({
      onScreen: async () => {
        reads++;
        return reads === 1 ? CHROME_SHEET : chromePage;
      },
      press: async () => {},
      isAnswered: () => false,
      hasServerActivity: () => false,
      sleep: async () => {},
      maxLooks: 6,
      maxIdenticalTaps: 2,
      pollMs: 0,
    });

    expect(result.outcome).toBe("progressed");
    expect(result.taps).toBe(1);
  });

  test("does not report a stall once Jive's backend has already been invoked", async () => {
    let serverCalled = false;

    const result = await takeCredentialSheet({
      onScreen: async () => CHROME_SHEET,
      press: async () => {
        serverCalled = true;
      },
      isAnswered: () => false,
      hasServerActivity: () => serverCalled,
      sleep: async () => {},
      maxLooks: 5,
      maxIdenticalTaps: 2,
      pollMs: 0,
    });

    expect(result.outcome).toBe("progressed");
    expect(result.taps).toBe(5);
  });
});
