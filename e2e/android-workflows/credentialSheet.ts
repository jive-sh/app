import { Array as Arr, Option, pipe } from "effect";

export interface ShownElement {
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface WindowFocus {
  readonly maybeCurrentFocus: Option.Option<string>;
  readonly maybeFocusedApp: Option.Option<string>;
}

export const CREDENTIAL_MANAGER_PACKAGE = "com.android.credentialmanager";
const CREDENTIAL_SELECTOR_COMPONENT = "com.android.credentialmanager/.CredentialSelectorActivity";
const CREDENTIAL_SELECTOR_WINDOW = "com.android.credentialmanager/com.android.credentialmanager.CredentialSelectorActivity";

const SHEET_ACTION_LABELS: ReadonlyArray<string> = ["Create", "Continue", "Save", "Create passkey", "Sign in", "Use passkey"];
const PROMPT_TITLES: ReadonlyArray<string> = ["Sign in with a passkey", "Create a passkey"];

/** Extracts `mCurrentFocus` and `mFocusedApp` from `dumpsys window displays`. */
export function parseWindowFocus(displaysDump: string): WindowFocus {
  const readField = (field: "mCurrentFocus" | "mFocusedApp"): Option.Option<string> =>
    pipe(
      Arr.findFirst(displaysDump.split("\n"), (line) => line.trimStart().startsWith(field + "=")),
      Option.map((line) =>
        line
          .trimStart()
          .slice(field.length + 1)
          .trim(),
      ),
      Option.filter((value) => value !== "" && value !== "null"),
    );
  return {
    maybeCurrentFocus: readField("mCurrentFocus"),
    maybeFocusedApp: readField("mFocusedApp"),
  };
}

/** Whether Android's Credential Manager selector currently holds window focus. */
export function isCredentialSheetFocused(focus: WindowFocus): boolean {
  return Option.exists(focus.maybeCurrentFocus, (current) => current.includes(CREDENTIAL_SELECTOR_WINDOW) || current.includes(CREDENTIAL_SELECTOR_COMPONENT));
}

/** Formats `WindowFocus` for CI diagnostics. */
export function formatWindowFocus(focus: WindowFocus): string {
  const current = Option.getOrElse(focus.maybeCurrentFocus, () => "none");
  const app = Option.getOrElse(focus.maybeFocusedApp, () => "none");
  return `mCurrentFocus=${current}, mFocusedApp=${app}`;
}

/** Selects the primary action button on Android's Credential Manager sheet, falling back to Jive's offer entry. */
export function pickSheetAction(shown: ReadonlyArray<ShownElement>): Option.Option<ShownElement> {
  return pipe(
    Arr.findFirst(shown, ({ label }) => SHEET_ACTION_LABELS.includes(label)),
    Option.orElse(() => Arr.findFirst(shown, ({ label }) => label.includes("Jive ("))),
  );
}

/** Whether Android's biometric/PIN verification prompt is on screen. */
export function isSystemPrompt(shown: ReadonlyArray<ShownElement>): boolean {
  return shown.some(({ label }) => PROMPT_TITLES.includes(label));
}

/** Stable signature of the sheet screen and tapped button, used to detect unresponsive taps. */
export function sheetTapSignature(shown: ReadonlyArray<ShownElement>, target: ShownElement): string {
  return `${target.label}@${target.x},${target.y}::${shown.map(({ label }) => label).join("|")}`;
}

export type SheetTakeOutcome = "progressed" | "stalled";

export const DEFAULT_FOCUS_TIMEOUT_MS = 8000;
export const DEFAULT_FOCUS_POLL_MS = 200;
export const DEFAULT_SHEET_SETTLE_MS = 700;
export const DEFAULT_MAX_SHEET_LOOKS = 20;
export const DEFAULT_MAX_IDENTICAL_TAPS = 4;
export const DEFAULT_TAP_POLL_MS = 1200;

/**
 * Waits for Android's Credential Manager selector to acquire window focus via `dumpsys window displays`, then waits a
 * short settle interval so Compose finishes drawing its dialog window before `uiautomator dump` toggles accessibility.
 */
export async function waitForCredentialSheetFocus(options: {
  readonly readDisplays: () => Promise<string>;
  readonly isAnswered: () => boolean;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly pollMs: number;
  readonly settleMs: number;
}): Promise<{ readonly focused: boolean; readonly focus: WindowFocus }> {
  const { readDisplays, isAnswered, sleep, now, timeoutMs, pollMs, settleMs } = options;
  const deadline = now() + timeoutMs;
  let lastFocus: WindowFocus = { maybeCurrentFocus: Option.none(), maybeFocusedApp: Option.none() };

  while (now() < deadline) {
    if (isAnswered()) return { focused: false, focus: lastFocus };
    lastFocus = parseWindowFocus(await readDisplays());
    if (isCredentialSheetFocused(lastFocus)) {
      if (settleMs > 0) await sleep(settleMs);
      return { focused: true, focus: lastFocus };
    }
    await sleep(pollMs);
  }
  return { focused: false, focus: lastFocus };
}

/**
 * Taps Jive's action button on Android's Credential Manager sheet until Android's prompt opens or the website gets its
 * answer. Returns `"stalled"` when repeated taps against the identical sheet state produce no effect and neither Jive's
 * server nor the website observed any progress.
 */
export async function takeCredentialSheet(options: {
  readonly onScreen: () => Promise<ReadonlyArray<ShownElement>>;
  readonly press: (element: ShownElement) => Promise<unknown>;
  readonly isAnswered: () => boolean;
  readonly hasServerActivity: () => boolean;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly maxLooks: number;
  readonly maxIdenticalTaps: number;
  readonly pollMs: number;
}): Promise<{ readonly outcome: SheetTakeOutcome; readonly lastShown: ReadonlyArray<ShownElement>; readonly taps: number }> {
  const { onScreen, press, isAnswered, hasServerActivity, sleep, maxLooks, maxIdenticalTaps, pollMs } = options;
  let maybeLastSignature = Option.none<string>();
  let identicalReads = 0;
  let taps = 0;
  let lastShown: ReadonlyArray<ShownElement> = [];

  for (let look = 0; look < maxLooks && !isAnswered(); look++) {
    const shown = await onScreen();
    lastShown = shown;
    if (isAnswered() || isSystemPrompt(shown)) return { outcome: "progressed", lastShown, taps };
    const maybeButton = pickSheetAction(shown);
    if (Option.isSome(maybeButton)) {
      const signature = sheetTapSignature(shown, maybeButton.value);
      if (Option.contains(maybeLastSignature, signature)) {
        identicalReads++;
      } else {
        maybeLastSignature = Option.some(signature);
        identicalReads = 1;
      }
      if (identicalReads > maxIdenticalTaps && !hasServerActivity() && !isAnswered()) {
        return { outcome: "stalled", lastShown, taps };
      }
      await press(maybeButton.value);
      taps++;
    } else {
      maybeLastSignature = Option.none();
      identicalReads = 0;
    }
    await sleep(pollMs);
  }
  return { outcome: "progressed", lastShown, taps };
}
