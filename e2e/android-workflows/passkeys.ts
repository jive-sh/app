import { createHash, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { resolve } from "node:path";
import { Array as Arr, Option, pipe, Schema } from "effect";
import { bundle } from "../support/bundle";
import { log, logError, logWarning } from "../support/log";
import { createAdbClient } from "./adb";
import {
  CREDENTIAL_MANAGER_PACKAGE,
  DEFAULT_FOCUS_POLL_MS,
  DEFAULT_FOCUS_TIMEOUT_MS,
  DEFAULT_MAX_IDENTICAL_TAPS,
  DEFAULT_MAX_SHEET_LOOKS,
  DEFAULT_SHEET_SETTLE_MS,
  DEFAULT_TAP_POLL_MS,
  formatWindowFocus,
  parseWindowFocus,
  takeCredentialSheet,
  waitForCredentialSheetFocus,
  type ShownElement,
} from "./credentialSheet";
import { startFixture } from "./fixture";
import { ASKS, WebsiteAnswer, type Ask } from "./websiteAnswer";

/**
 * Jive as Android's own passkey provider: a website in each real browser asks for a passkey, Android's sheet shows what
 * Jive offers for it, and Android's prompt asks for the PIN before Jive makes a passkey or signs in with one. Runs after
 * `run.ts` in the same emulator, on the APK that installed.
 */

const EVIDENCE = ".e2e/android-workflows/evidence/passkeys-";
const APP = "sh.jive.app";
const SERVICE = APP + "/sh.jive.passkeyprovider.JiveCredentialProviderService";
const SITE = "http://localhost:8765";
const ORGANIZATION = "jive-sh";
const OFFER = `Jive (${ORGANIZATION})`;

const base64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest();
const wait = (milliseconds: number) => Bun.sleep(milliseconds);

// ---- the organization's server ------------------------------------------------------------------------------------------

const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const saved = {
  credentialId: base64Url(randomBytes(32)),
  publicKeySpki: base64Url(keys.publicKey.export({ type: "spki", format: "der" })),
  rpId: "localhost",
};
const Creation = Schema.Struct({ rpId: Schema.String, origin: Schema.String, challenge: Schema.String });
const readCreation = Schema.decodeUnknownSync(Creation);
const readAssertion = Schema.decodeUnknownSync(
  Schema.Struct({ rpId: Schema.String, credentialId: Schema.String, signedBytes: Schema.Struct({ $bytes: Schema.String }) }),
);
const created: Array<typeof Creation.Type> = [];
let signatures = 0;

// ---- the website ---------------------------------------------------------------------------------------------------------

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Passkey website</title>
<style>button{display:block;width:90%;height:56px;margin:8px;font-size:20px}</style>
<main data-challenge="${base64Url(randomBytes(32))}" data-unknown="${base64Url(randomBytes(32))}" data-known="${saved.credentialId}">
${ASKS.map((ask) => `<button data-ask="${ask}">Ask ${ask}</button>`).join("\n")}
<p id="state">waiting</p>
</main>
<script src="/passkeys.js"></script>`;
const script = await bundle("../android-workflows/passkeyWebsite.ts", "iife");
const readAnswer = Schema.decodeUnknownSync(WebsiteAnswer);
const answers: Array<WebsiteAnswer> = [];

const fixture = startFixture({
  pages: new Map([
    ["/passkeys", async () => new Response(PAGE, { headers: { "content-type": "text/html" } })],
    ["/passkeys.js", async () => new Response(script, { headers: { "content-type": "application/javascript" } })],
    [
      "/passkey-answer",
      async (request: Request) => {
        const answer = readAnswer(await request.json());
        log("The website got", JSON.stringify(answer));
        answers.push(answer);
        return Response.json({});
      },
    ],
  ]),
  functions: new Map<string, (args: unknown) => Promise<unknown>>([
    ["organizationMemberships:list", async () => ({ role: "owner", users: [] })],
    [
      "keys:createPasskey",
      async (args) => {
        created.push(readCreation(args));
        return saved;
      },
    ],
    [
      "keys:signPasskeyAssertion",
      async (args) => {
        const { rpId, credentialId, signedBytes } = readAssertion(args);
        if (rpId !== saved.rpId || credentialId !== saved.credentialId) throw new Error("Jive asked to sign for a different site or credential");
        signatures++;
        const signature = sign("sha256", Buffer.from(signedBytes.$bytes, "base64"), { key: keys.privateKey, dsaEncoding: "ieee-p1363" });
        return { signature: { $bytes: signature.toString("base64") } };
      },
    ],
  ]),
});

// ---- the phone -----------------------------------------------------------------------------------------------------------

const device = createAdbClient({ timeoutSeconds: 120, diagnosticsPath: EVIDENCE + "adb-diagnostics.log" });
const adb = device.bytes;
const shell = device.shell;

type Shown = ShownElement;
const getMatch = (within: string, pattern: RegExp): Option.Option<string> => Option.map(Option.fromNullOr(pattern.exec(within)), ([whole]) => whole);
/** One attribute of a node of the screen, empty when the node doesn't have it. */
const attributeOf = (node: string, name: string): string =>
  Option.match(getMatch(node, new RegExp(` ${name}="[^"]*"`)), { onNone: () => "", onSome: (found) => found.slice(name.length + 3, -1) });
const getEdges = Schema.decodeUnknownOption(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]));
/** A node's text, which may be empty, and its middle. */
const getShown = (node: string): Option.Option<Shown> => {
  const text = attributeOf(node, "text");
  return pipe(
    getEdges(Array.from(attributeOf(node, "bounds").matchAll(/\d+/g), ([digits]) => Number(digits))),
    Option.map(([left, top, right, bottom]) => ({
      label: text === "" ? attributeOf(node, "content-desc") : text,
      x: Math.round((left + right) / 2),
      y: Math.round((top + bottom) / 2),
    })),
  );
};
async function readNodes(): Promise<ReadonlyArray<string>> {
  const file = "/sdcard/passkeys.xml";
  await shell("rm", "-f", file);
  await shell("uiautomator", "dump", file).catch(() => "");
  const xml = await shell("cat", file).catch(() => "");
  return Array.from(xml.matchAll(/<node [^>]*>/g), ([node]) => node);
}
/** Everything with a text on the screen now, and where to tap it. */
const onScreen = async (): Promise<ReadonlyArray<Shown>> => Arr.getSomes((await readNodes()).map(getShown)).filter(({ label }) => label !== "");
const offersIn = (shown: ReadonlyArray<Shown>) => shown.filter(({ label }) => label.includes("Jive ("));
const press = ({ x, y }: Shown) => shell("input", "tap", String(x), String(y));
const capture = async (name: string) => {
  await Bun.write(EVIDENCE + name + ".png", await adb("exec-out", "screencap", "-p"));
  await Bun.write(EVIDENCE + name + ".json", JSON.stringify(await onScreen()));
};
/** Android leaves its prompt out of its own screenshots, so the emulator takes this one of the whole display. */
const captureDisplay = async (name: string) => {
  const output = await device.textWithTimeout(30, "emu", "screenrecord", "screenshot", resolve(EVIDENCE + name + ".png"));
  log("The emulator's screenshot of", name, output.trim());
  await Bun.write(EVIDENCE + name + ".json", JSON.stringify(await onScreen()));
};

const PIN = "1234";
const typePin = async () => {
  await shell("input", "text", PIN);
  await shell("input", "keyevent", "KEYCODE_ENTER");
};
/** Answers Android's prompt. When the phone turns, Android draws it again without the cursor in its field. */
const enterPin = async () => {
  const maybeField = Arr.findFirst(await readNodes(), (node) => attributeOf(node, "password") === "true");
  await press(
    pipe(
      maybeField,
      Option.flatMap(getShown),
      Option.getOrThrowWith(() => new Error("Android's prompt has no field for the PIN")),
    ),
  );
  await wait(1000);
  await typePin();
};
const removeScreenLock = () => shell("locksettings", "clear", "--old", PIN);
/** Whatever an earlier step left: a PIN, and the phone upright. */
const resetPhone = async () => {
  await removeScreenLock().catch(() => "");
  await shell("locksettings", "set-pin", PIN);
  await turnPhone("upright");
};
const turnPhone = (way: "upright" | "sideways") => shell("settings", "put", "system", "user_rotation", way === "upright" ? "0" : "1");

type Look = (shown: ReadonlyArray<Shown>) => Option.Option<Shown>;
const labelled =
  (...labels: ReadonlyArray<string>): Look =>
  (shown) =>
    Arr.findFirst(shown, ({ label }) => labels.includes(label));
/** What the screen shows of `look` within that time, tapping away whatever is in the way. */
async function lookFor(look: Look, { seconds, dismiss }: { readonly seconds: number; readonly dismiss: ReadonlyArray<string> }): Promise<Option.Option<Shown>> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const shown = await onScreen();
    const maybeFound = look(shown);
    if (Option.isSome(maybeFound)) return maybeFound;
    const maybeInTheWay = labelled(...dismiss)(shown);
    if (Option.isSome(maybeInTheWay)) await press(maybeInTheWay.value);
    await wait(500);
  }
  return Option.none();
}
async function waitFor(what: string, look: Look, dismiss: ReadonlyArray<string> = []): Promise<Shown> {
  const maybeFound = await lookFor(look, { seconds: 60, dismiss });
  if (Option.isSome(maybeFound)) return maybeFound.value;
  throw new Error(`The screen never showed ${what}. It shows ${JSON.stringify((await onScreen()).map(({ label }) => label))}`);
}

// ---- each browser --------------------------------------------------------------------------------------------------------

interface Browser {
  readonly name: string;
  readonly packageName: string;
}
/** What a browser's welcome pages ask before they let anyone browse. */
const WELCOME = [
  "Close app",
  "Continue",
  "Not now",
  "Skip",
  "Save and continue",
  "Save and start browsing",
  "Start browsing",
  "Get started",
  "No thanks",
  "Got it",
  "Don’t allow",
  "Use without an account",
];

const isAnswered = (index: number) => answers.length > index;
async function waitForAnswer(index: number): Promise<WebsiteAnswer> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const maybeAnswer = Arr.get(answers, index);
    if (Option.isSome(maybeAnswer)) return maybeAnswer.value;
    await wait(300);
  }
  throw new Error("The website never got an answer");
}
/** The passkey the website got. Throws, with the browser's reason, when it got none. */
async function waitForPasskey(index: number) {
  const answer = await waitForAnswer(index);
  if (answer.kind === "refused") throw new Error("The website got no passkey: " + answer.error);
  const part = (name: string) =>
    pipe(
      Option.fromUndefinedOr(answer.parts[name]),
      Option.getOrThrowWith(() => new Error("The website's answer has no " + name)),
      (text) => Buffer.from(text, "base64url"),
    );
  return { id: answer.id, part };
}

function check(holds: boolean, what: string): void {
  log(holds ? "ok" : "FAILED", what);
  if (!holds) throw new Error(what);
}
const readClientData = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ origin: Schema.String })));

/** What Jive's part of an answer says of the person, in the flags WebAuthn puts after the site's hash. */
const PRESENT = 0x01;
const VERIFIED = 0x04;
const NEW_PASSKEY = 0x40;
const flagsOf = ({ part }: Awaited<ReturnType<typeof waitForPasskey>>) => part("authenticatorData").readUInt8(32);
/** How often the organization's server made a passkey or signed with one. */
const served = () => signatures + created.length;
const jiveInSheet: Look = (shown) => Arr.findFirst(shown, ({ label }) => label.includes("Jive"));
const isPrompt: Look = labelled("Sign in with a passkey", "Create a passkey");

interface Step {
  readonly what: string;
  readonly run: () => Promise<void>;
}

/** Runs each step in the browser from a fresh start, and says which failed. */
async function checkBrowser({ name, packageName }: Browser): Promise<ReadonlyArray<string>> {
  /** The website's buttons, as they were when it opened: Chrome stops telling where they are after a while. */
  let buttons: ReadonlyArray<Shown> = [];
  const isWebsite: Look = (shown) => Arr.findFirst(shown, ({ label }) => label === "Passkey website" || label.startsWith("Ask "));
  const openWebsite = async () => {
    buttons = [];
    // The welcome pages forget the address the browser was opened with, so it is opened again after them.
    for (let opening = 0; opening < 5 && buttons.length === 0; opening++) {
      await shell("am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", SITE + "/passkeys", "-p", packageName);
      if (Option.isNone(await lookFor(labelled("Ask unknown"), { seconds: 25, dismiss: WELCOME }))) continue;
      await wait(1500);
      buttons = (await onScreen()).filter(({ label }) => label.startsWith("Ask "));
    }
  };
  /** Presses a button of the website, and says which of its answers will be the one to that. */
  const askFor = async (ask: Ask): Promise<number> => {
    const index = answers.length;
    await waitFor(`the website in ${name}`, isWebsite);
    await press(Option.getOrThrowWith(labelled("Ask " + ask)(buttons), () => new Error(`${name} never showed the button for ${ask}`)));
    return index;
  };
  interface AskJiveOptions {
    readonly waitWhat: string;
    readonly look: Look;
    readonly dismiss: ReadonlyArray<string>;
    readonly whileSheetIsOpen: () => Promise<unknown>;
    readonly restoreBeforeRetry: () => Promise<unknown>;
  }
  const defaultAskJiveOptions: AskJiveOptions = {
    waitWhat: "Jive in Android's sheet",
    look: jiveInSheet,
    dismiss: ["Continue"],
    whileSheetIsOpen: async () => {},
    restoreBeforeRetry: async () => {},
  };
  /** Asks and takes Jive, retrying if Android's Credential Manager sheet stalls unfocused before Jive is invoked. */
  const askJive = async (ask: Ask, options: AskJiveOptions = defaultAskJiveOptions): Promise<number> => {
    const { waitWhat, look, dismiss, whileSheetIsOpen, restoreBeforeRetry } = options;
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const before = served();
      const index = await askFor(ask);
      const { focused, focus } = await waitForCredentialSheetFocus({
        readDisplays: () => shell("dumpsys", "window", "displays"),
        isAnswered: () => isAnswered(index),
        sleep: wait,
        now: Date.now,
        timeoutMs: DEFAULT_FOCUS_TIMEOUT_MS,
        pollMs: DEFAULT_FOCUS_POLL_MS,
        settleMs: DEFAULT_SHEET_SETTLE_MS,
      });
      if (!focused && !isAnswered(index)) {
        log(`${name}, ${ask}: CredentialSelector did not take focus before dump (${formatWindowFocus(focus)})`);
      }
      await waitFor(waitWhat, look, dismiss);
      await whileSheetIsOpen();
      const result = await takeCredentialSheet({
        onScreen,
        press,
        isAnswered: () => isAnswered(index),
        hasServerActivity: () => served() > before,
        sleep: wait,
        maxLooks: DEFAULT_MAX_SHEET_LOOKS,
        maxIdenticalTaps: DEFAULT_MAX_IDENTICAL_TAPS,
        pollMs: DEFAULT_TAP_POLL_MS,
      });
      if (result.outcome === "progressed") return index;
      const focusAfter = parseWindowFocus(await shell("dumpsys", "window", "displays").catch(() => ""));
      logWarning(
        `${name}, ${ask}: Android's Credential Manager sheet stalled after ${result.taps} tap(s) on attempt ${attempt}/${maxAttempts} (${formatWindowFocus(focusAfter)}; screen=${JSON.stringify(result.lastShown.map(({ label }) => label))})`,
      );
      if (attempt === maxAttempts) return index;
      await shell("am", "force-stop", CREDENTIAL_MANAGER_PACKAGE).catch(() => "");
      await shell("am", "force-stop", packageName);
      await restoreBeforeRetry();
      await openWebsite();
    }
    throw new Error(`${name}, ${ask}: exhausted Credential Manager sheet retries`);
  };
  /** The same up to Android's prompt, which must come before the server hears of it and say only what it is for. */
  const openPrompt = async (ask: Ask): Promise<number> => {
    const before = served();
    const index = await askJive(ask);
    const title = ask.startsWith("create") ? "Create a passkey" : "Sign in with a passkey";
    await waitFor("Android's prompt", labelled(title));
    check(Option.isSome(labelled("localhost")(await onScreen())), `${name}, ${ask}: Android's prompt names the website`);
    check(served() === before && !isAnswered(index), `${name}, ${ask}: nothing is made or signed while the prompt is open`);
    return index;
  };
  const checkFlags = async (index: number, expected: number, what: string) => {
    const flags = flagsOf(await waitForPasskey(index));
    check(flags === expected, `${name}, ${what} (flags 0x${flags.toString(16)})`);
  };
  /** The website's request ended without a passkey, and the server never heard of it. */
  const checkRefused = async (index: number, before: number, what: string) => {
    const answer = await waitForAnswer(index);
    check(answer.kind === "refused" && served() === before, `${name}, ${what} (${answer.kind === "refused" ? answer.error : "got a passkey"})`);
  };

  const steps: ReadonlyArray<Step> = [
    {
      what: "offers",
      run: async () => {
        // A listed credential Jive doesn't have. Android may show its own sheet, without Jive in it.
        const unknown = await askFor("unknown");
        let offered = 0;
        for (let look = 0; look < 6 && !isAnswered(unknown); look++) {
          offered = Math.max(offered, offersIn(await onScreen()).length);
          await wait(700);
        }
        await capture(name + "-unknown");
        check(offered === 0, `${name}: a site that lists an unknown credential sees no Jive entry (${offered})`);
        for (let back = 0; back < 4 && !isAnswered(unknown); back++) {
          await shell("input", "keyevent", "KEYCODE_BACK");
          await wait(1500);
        }
        await waitForAnswer(unknown);
      },
    },
    {
      what: "sign-in",
      run: async () => {
        // The one Jive has.
        const known = await askJive("known", {
          ...defaultAskJiveOptions,
          waitWhat: "Jive's passkey",
          look: (shown) => Arr.head(offersIn(shown)),
          dismiss: [],
          whileSheetIsOpen: async () => {
            const offers = offersIn(await onScreen()).map(({ label }) => label);
            await capture(name + "-known");
            check(
              offers.length === 1 && offers.every((label) => label.includes(OFFER)),
              `${name}: a site that lists Jive's credential sees exactly one Jive entry (${offers.join(" | ")})`,
            );
          },
        });
        await waitFor("Android's prompt", labelled("Sign in with a passkey"));
        await captureDisplay(name + "-prompt-sign-in");
        await enterPin();
        const signedIn = await waitForPasskey(known);
        check(flagsOf(signedIn) === (PRESENT | VERIFIED), `${name}: the website is told the person was verified`);
        const clientData = signedIn.part("clientDataJSON");
        const authenticatorData = signedIn.part("authenticatorData");
        check(signedIn.id === saved.credentialId, `${name}: the website gets the credential it listed`);
        check(readClientData(clientData.toString()).origin === SITE, `${name}: the client data names the website`);
        check(authenticatorData.subarray(0, 32).equals(sha256("localhost")), `${name}: the answer is for the website's own id`);
        check(
          verify("sha256", Buffer.concat([authenticatorData, sha256(clientData)]), keys.publicKey, signedIn.part("signature")),
          `${name}: the website can verify the signature`,
        );
      },
    },
    {
      what: "create",
      run: async () => {
        // A new passkey, for a site that leaves its id out.
        const madeBefore = created.length;
        const create = await askJive("create", {
          ...defaultAskJiveOptions,
          waitWhat: "Jive as the place to save it",
          whileSheetIsOpen: async () => {
            await capture(name + "-create");
          },
        });
        await waitFor("Android's prompt", labelled("Create a passkey"));
        await captureDisplay(name + "-prompt-create");
        check(created.length === madeBefore, `${name}: no passkey is made while the prompt is open`);
        await enterPin();
        const newPasskey = await waitForPasskey(create);
        check(newPasskey.id === saved.credentialId, `${name}: the website gets the new passkey`);
        check(flagsOf(newPasskey) === (PRESENT | VERIFIED | NEW_PASSKEY), `${name}: the new passkey says the person was verified`);
        const made = created.slice(madeBefore);
        const origins = made.map(({ origin }) => origin).join(" | ");
        check(made.length === 1 && made.every(({ rpId }) => rpId === "localhost"), `${name}: the passkey is made for the website's host`);
        check(origins === SITE, `${name}: ${packageName} is believed about its website (${origins})`);
      },
    },
    {
      what: "required",
      run: async () => {
        for (const ask of ["known required", "create required"] as const) {
          const index = await openPrompt(ask);
          await enterPin();
          await checkFlags(index, PRESENT | VERIFIED | (ask === "create required" ? NEW_PASSKEY : 0), ask + ": the PIN verifies the person");
        }
      },
    },
    {
      what: "discouraged",
      run: async () => {
        for (const ask of ["known discouraged", "create discouraged"] as const) {
          const index = await askJive(ask);
          check(Option.isNone(isPrompt(await onScreen())), `${name}, ${ask}: Android doesn't prompt`);
          await checkFlags(index, PRESENT | (ask === "create discouraged" ? NEW_PASSKEY : 0), ask + ": the website is told nobody was verified");
        }
      },
    },
    {
      what: "cancelled",
      run: async () => {
        for (const ask of ["known", "create"] as const) {
          const before = served();
          const index = await openPrompt(ask);
          // The first press may only close the keyboard.
          for (let back = 0; back < 4 && !isAnswered(index); back++) {
            await shell("input", "keyevent", "KEYCODE_BACK");
            await wait(2000);
          }
          await checkRefused(index, before, ask + ": cancelling the prompt cancels the request");
        }
      },
    },
    {
      what: "turned",
      run: async () => {
        // Turning the phone keeps the one prompt, and its PIN still answers the request.
        const beforeTurn = served();
        const turned = await openPrompt("known");
        await turnPhone("sideways");
        await wait(4000);
        await waitFor("Android's prompt sideways", labelled("Sign in with a passkey"));
        await captureDisplay(name + "-prompt-sideways");
        await turnPhone("upright");
        await wait(4000);
        await waitFor("Android's prompt upright again", labelled("Sign in with a passkey"));
        await enterPin();
        await checkFlags(turned, PRESENT | VERIFIED, "known: the prompt survives turning the phone");
        await wait(2000);
        check(served() === beforeTurn + 1 && Option.isNone(isPrompt(await onScreen())), `${name}, known: turning the phone prompts and signs once`);
      },
    },
    {
      what: "locked",
      run: async () => {
        // Locking the phone ends the prompt and the request.
        const beforeLock = served();
        const locked = await openPrompt("known");
        await shell("input", "keyevent", "KEYCODE_SLEEP");
        await wait(3000);
        await shell("input", "keyevent", "KEYCODE_WAKEUP");
        await capture(name + "-locked");
        await shell("wm", "dismiss-keyguard");
        await wait(2000);
        await typePin();
        await checkRefused(locked, beforeLock, "known: locking the phone cancels the request");
        await waitFor(`the website in ${name} after unlocking`, isWebsite);
      },
    },
    {
      what: "no-screen-lock",
      run: async () => {
        // Browsers ask no provider on a phone without a screen lock, so it goes away while Android's sheet is open.
        for (const ask of ["known required", "create required"] as const) {
          const before = served();
          const index = await askJive(ask, {
            ...defaultAskJiveOptions,
            whileSheetIsOpen: removeScreenLock,
            restoreBeforeRetry: () => shell("locksettings", "set-pin", PIN),
          });
          await checkRefused(index, before, ask + ": without a screen lock the request is refused");
          await shell("locksettings", "set-pin", PIN);
        }
        for (const ask of ["known", "create"] as const) {
          const index = await askJive(ask, {
            ...defaultAskJiveOptions,
            whileSheetIsOpen: removeScreenLock,
            restoreBeforeRetry: () => shell("locksettings", "set-pin", PIN),
          });
          await checkFlags(index, PRESENT | (ask === "create" ? NEW_PASSKEY : 0), ask + ": without a screen lock the website is told nobody was verified");
          await shell("locksettings", "set-pin", PIN);
        }
      },
    },
  ];
  const failures: Array<string> = [];
  for (const { what, run } of steps) {
    try {
      await resetPhone();
      await openWebsite();
      await run();
    } catch (error) {
      const focus = parseWindowFocus(await shell("dumpsys", "window", "displays").catch(() => ""));
      logError(`${name}, ${what} window focus on failure: ${formatWindowFocus(focus)}`);
      failures.push(`${name}, ${what}: ${String(error)}`);
      await capture(`${name}-${what}-failure`);
      await shell("am", "force-stop", CREDENTIAL_MANAGER_PACKAGE).catch(() => "");
    }
    await shell("am", "force-stop", packageName);
  }
  return failures;
}

const versionOf = async (packageName: string) =>
  Option.getOrElse(getMatch(await shell("dumpsys", "package", packageName), /versionName=\S+/), () => "not installed");

try {
  await device.reverse("tcp:8765", "tcp:8765");
  fixture.configure("light");
  fixture.answer("keys:listPasskeys", [saved]);
  fixture.answer("linkedDevices:list", {
    activeWithinMs: 300_000,
    devices: [{ deviceId: "current", name: "Fixture phone", kind: "phone", thisDevice: true, signedIn: true, activeNow: true, sessionAdmin: true }],
  });
  await shell("settings", "put", "secure", "credential_service_primary", SERVICE);
  await shell("settings", "put", "secure", "credential_service", SERVICE);
  await shell("am", "force-stop", APP);
  // By its address, since the app otherwise reopens the page that the check before this one ended on.
  await shell("am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", "https://jive.sh/", "-n", APP + "/.MainActivity");
  // The app gives the system its passkeys as it starts, and this picture is of Sessions.
  const settled = Date.now() + 20_000;
  const isSessions = async () => (await onScreen()).some(({ label }) => label === "Log out");
  while (!(await isSessions())) {
    if (Date.now() > settled + 20_000) {
      await capture("app-failure");
      throw new Error("The app never showed Sessions");
    }
    await wait(1_000);
  }
  await wait(Math.max(0, settled - Date.now()));
  await capture("app");
  // The emulator's own launcher stops responding now and then, and Android says so over whatever is open.
  await shell("settings", "put", "global", "hide_error_dialogs", "1");
  // With a PIN the phone would otherwise lock itself between two steps.
  await shell("svc", "power", "stayon", "true");
  await shell("settings", "put", "secure", "lock_screen_lock_after_timeout", "0");
  await shell("settings", "put", "system", "accelerometer_rotation", "0");
  // Chrome's own switches: no welcome pages, and Credential Manager, which the emulator's older Chrome leaves off.
  await shell(
    "echo '_ --disable-fre --no-first-run --enable-features=WebAuthenticationAndroidCredMan:gpm_in_cred_man/true/min_gms_core_version_no_dots/0' > /data/local/tmp/chrome-command-line",
  );
  await shell("am", "set-debug-app", "--persistent", "com.android.chrome");

  const browsers: ReadonlyArray<Browser> = [
    { name: "firefox", packageName: "org.mozilla.firefox" },
    { name: "chrome", packageName: "com.android.chrome" },
  ];
  const failures: Array<string> = [];
  for (const browser of browsers) {
    log(browser.name, await versionOf(browser.packageName));
    failures.push(...(await checkBrowser(browser)));
  }
  if (failures.length > 0) throw new Error(failures.join("\n"));
  // By preferred, required, discouraged, a turned phone and one without a screen lock.
  check(signatures === 5 * browsers.length, `Jive signed only for the requests that got a passkey (${signatures})`);
} catch (error) {
  await device.writeDiagnostics("passkeys-failure");
  logError(error);
  process.exitCode = 1;
} finally {
  await removeScreenLock().catch((error: unknown) => logError("The PIN stays on the emulator:", error));
  await device.saveLogcat(EVIDENCE + "logcat.txt");
  fixture.server.stop(true).catch((error: unknown) => logError("The fixture's server didn't stop:", error));
}
