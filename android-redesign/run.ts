/// <reference types="bun" />
import { mkdirSync, writeFileSync } from "node:fs";
import { crashEvidence } from "./crashAttribution";
// Usage: bun run.ts candidate  (two copies of the 0.5.0 APK holding the candidate's JavaScript, network off)
//        bun run.ts live       (the untouched 0.5.0 APK, network on, taking the update production offers)
const mode = process.argv[2]!;
mkdirSync("out", { recursive: true });
const PACKAGE = "sh.jive.app";
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `  [${detail.slice(0, 500)}]`}`); };
const note = (t: string) => console.log(`NOTE  ${t}`);
const adb = (...args: ReadonlyArray<string>) => { const r = Bun.spawnSync(["timeout", "90", "adb", ...args], { stdout: "pipe", stderr: "pipe" }); return { code: r.exitCode, bytes: r.stdout, text: r.stdout.toString(), err: r.stderr.toString() }; };
const shell = (c: string) => { const r = adb("shell", c); return (r.text + r.err).trim(); };
const pause = (s: number) => Bun.sleep(s * 1000);
interface Node { readonly words: ReadonlyArray<string>; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly pkg: string }
const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replaceAll("&quot;", "\"").replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
let dumps = 0;
async function screen(name?: string): Promise<ReadonlyArray<Node>> {
  for (let i = 0; i < 4; i++) {
    const said = shell("uiautomator dump /sdcard/u.xml");
    const xml = adb("exec-out", "cat", "/sdcard/u.xml").text; shell("rm -f /sdcard/u.xml");
    if (name !== undefined) writeFileSync(`out/${name}.xml`, xml);
    const nodes = [...xml.matchAll(/<node ([^>]*?)\/?>/g)].flatMap((m) => {
      // Android quotes an attribute with ' when its text holds a ".
      const a = (k: string) => { const v = new RegExp(`(?:^| )${k}=(?:"([^"]*)"|'([^']*)')`).exec(m[1]!); return decode(v?.[1] ?? v?.[2] ?? ""); };
      const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a("bounds"));
      return b === null ? [] : [{ words: [a("text"), a("content-desc")].filter((w) => w !== ""), x1: +b[1]!, y1: +b[2]!, x2: +b[3]!, y2: +b[4]!, pkg: a("package") }];
    });
    if (nodes.length > 0) return nodes;
    if (dumps++ < 10) note(`no view tree: ${said.slice(0, 120)}`);
    await pause(3);
  }
  return [];
}
const is = (w: string) => (n: Node) => n.words.includes(w);
const has = (w: string) => (n: Node) => n.words.some((x) => x.includes(w));
async function waitFor(m: (n: Node) => boolean, seconds: number) { const end = Date.now() + seconds * 1000; for (;;) { const all = await screen(); const n = all.find(m); if (n !== undefined || Date.now() > end) return n; const wait = all.find((x) => x.pkg !== PACKAGE && x.words.includes("Wait")); if (wait !== undefined) { note("a System UI dialog was in the way"); shell(`input tap ${Math.round((wait.x1 + wait.x2) / 2)} ${Math.round((wait.y1 + wait.y2) / 2)}`); } await pause(2); } }
const tap = async (n: Node | undefined) => { if (n === undefined) return false; shell(`input tap ${Math.round((n.x1 + n.x2) / 2)} ${Math.round((n.y1 + n.y2) / 2)}`); await pause(3); return true; };
const shot = (name: string) => writeFileSync(`out/${name}.png`, adb("exec-out", "screencap", "-p").bytes);
const launch = () => shell(`am start -W -n ${PACKAGE}/.MainActivity`);
const stop = () => shell(`am force-stop ${PACKAGE}`);
const swipe = async () => { shell("input swipe 540 1600 540 700 400"); await pause(1.5); };
async function find(m: (n: Node) => boolean) { for (let i = 0; i < 8; i++) { const n = (await screen()).find(m); if (n !== undefined) return n; await swipe(); } return undefined; }
/** No two texts or controls are drawn over each other, unless one is inside the other; nothing is under Android's bars. */
async function clear(where: string) {
  const own = (await screen(where)).filter((n) => n.pkg === PACKAGE && n.words.length > 0 && n.x2 > n.x1 && n.y2 > n.y1);
  const inside = (a: Node, b: Node) => a.x1 >= b.x1 - 1 && a.x2 <= b.x2 + 1 && a.y1 >= b.y1 - 1 && a.y2 <= b.y2 + 1;
  const hits: Array<string> = [];
  for (const [i, a] of own.entries()) for (const b of own.slice(i + 1)) if (!inside(a, b) && !inside(b, a) && Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 2 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 2) hits.push(`${a.words[0]} over ${b.words[0]}`);
  check(`${where}: nothing is drawn over anything else`, own.length > 3 && hits.length === 0, hits.join(" | "));
  return own;
}
function noCrash(where: string) {
  const log = adb("logcat", "-d", "-v", "threadtime").text; writeFileSync(`out/${where}.logcat.txt`, log); adb("logcat", "-c");
  const evidence = crashEvidence(log, PACKAGE);
  writeFileSync(`out/${where}.crashes.json`, JSON.stringify(evidence, null, 2));
  const bad = evidence.filter((event) => event.fails).map((event) => event.line);
  const pid = shell(`pidof ${PACKAGE}`);
  check(`${where}: running, no crash and no JavaScript error in logcat`, pid !== "" && bad.length === 0, bad.slice(0, 5).join(" || ") || `pid ${pid}`);
}
const versionLine = async () => (await find(has("· runtime ")))?.words.find((w) => w.includes("· runtime ")) ?? "";
const install = (apk: string) => { const r = adb("install", "-r", apk); check(`${apk} installs`, (r.text + r.err).includes("Success"), (r.text + r.err).trim()); };

note(`Android ${shell("getprop ro.build.version.release")} API ${shell("getprop ro.build.version.sdk")} ${shell("wm size")}`);
/** Whether a real HTTP request from the device is answered. */
const probe = () => { const said = shell("(printf 'HEAD / HTTP/1.0\\r\\nHost: www.google.com\\r\\n\\r\\n'; sleep 4) | toybox nc -w 8 www.google.com 80 2>&1 | head -1").trim(); return { answered: /^HTTP\/1/.test(said), said: said.slice(0, 90) }; };
/** Cuts every way out at the test image's firewall and proves it, after proving the probe can see a way out. */
async function cutNetwork() {
  const root = adb("root"); adb("wait-for-device"); await pause(5); note("adb root: " + (root.text + root.err).trim() + ", now " + shell("whoami"));
  let before = probe(); for (let i = 0; i < 20 && !before.answered; i++) { await pause(3); before = probe(); }
  check("before cutting it, the emulator's network answers", before.answered, before.said);
  for (const tables of ["iptables", "ip6tables"]) { const said = shell(tables + " -w 10 -I OUTPUT ! -o lo -j REJECT"); if (said !== "") note(tables + ": " + said); }
  let after = probe(); for (let i = 0; i < 5 && after.answered; i++) { await pause(3); after = probe(); }
  check("the emulator's network is off", !after.answered, after.said);
  if (failures > 0) process.exit(1);
}
import { readSlateButton } from "./measure-button";

const which = process.argv[2];
const sizes = [
  { name: "360x640", width: 1080, height: 1920, density: 480 },
  { name: "412x915", width: 896, height: 2000, density: 350 },
];
const size = sizes.find(({ name }) => name === which);
if (size === undefined) throw new Error("Use a known phone size");
const { name, width, height, density } = size;
const prefix = name + "-";
const word = (text: string) => waitFor(is(text), 35);
const open = async (text: string) => check("Open " + text, await tap(await word(text)));
const screenshot = async (label: string, required: readonly string[], absent: readonly string[] = []) => {
  await pause(1);
  const all = await clear(prefix + label);
  for (const phrase of required) check(label + " shows " + phrase, all.some(has(phrase)));
  for (const phrase of absent) check(label + " hides " + phrase, !all.some(is(phrase)));
  shot(prefix + label);
};
const seek = async (text: string) => {
  for (let attempt = 0; attempt < 7; attempt++) {
    const found = (await screen()).find(is(text));
    if (found) return found;
    shell("input swipe " + Math.floor(width / 2) + " " + Math.floor(height * 0.8) + " " + Math.floor(width / 2) + " " + Math.floor(height * 0.45) + " 300");
    await pause(1);
  }
};
const deepLink = (params: string) => shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/" + params);
const insets = () => shell("wm size " + width + "x" + height) + shell("wm density " + density);

await cutNetwork();
insets();
install("copy-a.apk");
stop(); shell("pm clear " + PACKAGE); launch();
await word("Create an account");
adb("logcat", "-c");
shell("am crash " + PACKAGE); await pause(5);
const injectedLog = adb("logcat", "-d", "-v", "threadtime").text;
writeFileSync("out/injected-app-crash.logcat.txt", injectedLog);
const injected = crashEvidence(injectedLog, PACKAGE);
writeFileSync("out/injected-app-crash.crashes.json", JSON.stringify(injected, null, 2));
check("an actual application-package crash fails the crash gate", injected.some((event) => event.attribution === "application" && event.fails && event.line.includes("FATAL EXCEPTION")));
stop(); adb("logcat", "-c");
if (failures > 0) process.exit(1);

for (const theme of ["light", "dark"]) {
  shell("cmd uimode night " + (theme === "dark" ? "yes" : "no"));
  launch(); await word("Sign in");
  await screenshot(theme + "-signed-out", ["Create an account", "Sign in", "0.23.2 ·"], ["Appearance", "Sessions", "Keychain"]);
}
noCrash(name + "-signed-out");
stop(); install("copy-b.apk"); launch(); await word("This device");
await open("Keychain"); await word("Add a passkey");
await screenshot("dark-keychain", ["SSH key", "Passkeys", "Google Password Manager", "Add a passkey"]);
const pixels = adb("exec-out", "screencap", "-p").bytes;
const { crop, ...measurement } = readSlateButton(pixels);
writeFileSync("out/" + prefix + "dark-keychain-button.png", crop);
check("the full passkey label has visible text on both sides of the button centre", measurement.hasCenteredText, JSON.stringify(measurement));

for (const style of ["Flat", "Boxed"]) {
  await open("Preferences");
  await tap((await word(style)) ?? await word("✓ " + style)); await word("✓ " + style);
  await screenshot("dark-" + style + "-preferences", ["Tab style", "Appearance", "✓ " + style]);
  await open("Sessions"); await word("This device");
  await screenshot("dark-" + style + "-sessions", ["Sessions", "This device", "Session admin", "Log out"]);
  await open("Keychain"); await word("Add a passkey");
  await screenshot("dark-" + style + "-keychain", ["Passkeys", "Add a passkey", "Rename"]);
  await open("Profile"); await word("Git email");
  await screenshot("dark-" + style + "-profile", ["Username", "Git username", "Git email", "Change"]);
  await open("Organizations"); await word("Connectors");
  await screenshot("dark-" + style + "-connectors", ["Connectors", "Workflows", "Billing", "Users"]);
  for (const { tab, shown } of [{ tab: "Workflows", shown: "skill-refinement" }, { tab: "Billing", shown: "Hosting" }, { tab: "Users", shown: "Add" }]) {
    await open(tab); await word(shown);
    await screenshot("dark-" + style + "-" + tab.toLowerCase(), [tab, shown]);
  }
  const cases = [
    ["empty", "No workflows"],
    ["one", "jive-agentic-workflow-assign-feedback"],
    ["many", "jive-agentic-workflow-build-package"],
    ["failed", "Offline"],
    ["long", "jive-agentic-workflow-annotate-"],
  ] as const;
  for (const [fixture, label] of cases) {
    deepLink("?catalog=" + fixture);
    await open("Community");
    await waitFor(has(label), 30);
    await screenshot("dark-" + style + "-community-" + fixture, ["Community", "Workflows", label], ["Repository", "1.2.3"]);
    await open("Account");
  }
}
noCrash(name + "-all-tabs");

stop(); deepLink("login?request=test-request");
await word("Approve");
await screenshot("dark-approval", ["Approve Sign-In?", "Approve", "Refuse"]);
stop(); launch(); await word("This device");
deepLink("?fixture=no-organizations");
await pause(2); await open("Organizations"); await word("Create");
await screenshot("no-organizations", ["Organizations", "Name", "Hosting", "Create"], ["Connectors"]);
await open("Self-hosted");
await seek("Admin key");
await screenshot("self-hosted-form", ["Name", "Server address", "Admin key", "Create"]);
await open("Account"); await open("Keychain"); await word("Add a passkey");
deepLink("?fixture=expire"); await pause(2); shell("input keyevent KEYCODE_HOME"); await pause(3); launch();
await word("Sign in");
await screenshot("session-ended", ["Create an account", "Sign in", "0.23.2 ·"], ["Sessions", "Keychain", "Signed out"]);
noCrash(name + "-session-ended");
if (failures > 0) process.exit(1);
