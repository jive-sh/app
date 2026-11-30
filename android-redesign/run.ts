/// <reference types="bun" />
import { mkdirSync, writeFileSync } from "node:fs";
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
}
function noCrash(where: string) {
  const log = adb("logcat", "-d", "-v", "threadtime").text; writeFileSync(`out/${where}.logcat.txt`, log); adb("logcat", "-c");
  const bad = log.split("\n").filter((l) => /FATAL EXCEPTION|Fatal signal|E ReactNativeJS|JavascriptException|UnsatisfiedLink|Invariant Violation/.test(l));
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

const dark = async (on: boolean) => { shell(`cmd uimode night ${on ? "yes" : "no"}`); await pause(4); };
const dismiss = async () => { const w = (await screen()).find(is("Wait")); if (w !== undefined) { note("a System UI dialog was in the way"); await tap(w); } };
/** Pastes into the form's Name, which takes 80 characters, and compares with the key the page showed. */
const pasted = async (theme: string, key: string) => { const field = () => /<node [^>]*class="android.widget.EditText"[^>]*\/?>/.exec(shell("uiautomator dump /sdcard/p.xml > /dev/null; cat /sdcard/p.xml"))?.[0] ?? ""; const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(field()); if (b === null) { check(theme + ": the Name field is found", false); return; } shell("input tap " + Math.round((+b[1]! + +b[3]!) / 2) + " " + Math.round((+b[2]! + +b[4]!) / 2)); await pause(2); shell("input keyevent 279"); await pause(3); const text = decode(/ text="([^"]*)"/.exec(field())?.[1] ?? ""); check(theme + ": what Copy put on the clipboard is the key", text.length > 40 && key.startsWith(text), text + " ; " + key); for (let i = 0; i < 90; i += 30) shell("input keyevent " + "67 ".repeat(30)); shell("input keyevent KEYCODE_ESCAPE"); await pause(2); };
const open = async (n: Node | undefined, what: string) => { check(what, await tap(n)); };
const word = async (w: string) => waitFor(is(w), 40);
/** Nothing covered, nothing under the bars, and no forbidden title; then a picture. */
async function page(name: string, required: ReadonlyArray<string>, absent: ReadonlyArray<string> = []) {
  await dismiss(); await pause(1); await clear(name); const all = (await screen()).filter((n) => n.pkg === PACKAGE && n.words.length > 0);
  for (const w of required) check(`${name}: shows ${w}`, all.some((n) => n.words.some((x) => x === w || x.startsWith(w))));
  for (const w of ["Jive", "Connect your integrations and ship.", "Organizations registered", "Machines", "Security key", "Phone approval", "Accounts", ...absent]) check(`${name}: doesn't show ${w}`, !all.some((n) => n.words.includes(w)));
  const top = Math.min(...all.map((n) => n.y1)); check(`${name}: nothing under the status bar`, top >= 63, String(top));
  const high = all.filter((n) => n.x2 - n.x1 < 4 || n.y2 - n.y1 < 4).map((n) => n.words[0]); if (high.length > 0) note(`${name}: cut off or off screen: ${high.join(" | ")}`);
  shot(name);
}
note("size " + shell("wm size") + " density " + shell("wm density"));
await cutNetwork(); adb("logcat", "-c");
await dark(false);
install("copy-a.apk"); launch(); await waitFor(is("Create an account"), 90);
for (const theme of ["light", "dark"] as const) {
  await dark(theme === "dark"); await page(`${theme}-0-signed-out`, ["Create an account", "Sign in", "Appearance"], ["Account", "Organizations", "Linked Devices", "Keychain"]);
}
noCrash("a"); install("copy-b.apk"); stop(); await dark(false); launch();
check("signed in: Linked Devices draws", (await waitFor(is("Sign out"), 90)) !== undefined);
for (const theme of ["light", "dark"] as const) {
  await dark(theme === "dark");
  await open(await word("Account"), `${theme}: Account`); await open(await word("Linked Devices"), `${theme}: Linked Devices`);
  await page(`${theme}-1-linked-devices`, ["Account", "Organizations", "Linked Devices", "Keychain", "This device", "Signed in as android-simple", "Alex's phone", "● Active now", "Remote approval", "Appearance", "Sign out", "Rename", "History", "agenticloud", "✓ Trusted", "key bygone-resolute-puma"]);
  const tabs = ["Account", "Organizations", "Linked Devices", "Keychain"]; const now = await screen(); const at = tabs.map((t) => now.find(is(t))!);
  check(`${theme}: the strips go edge to edge`, at[0]!.x1 <= 2 && at[1]!.x2 >= 1078 && at[2]!.x1 <= 2 && at[3]!.x2 >= 1078 && at[0]!.x2 >= at[1]!.x1 - 2 && at[2]!.y1 >= at[0]!.y2 - 2 && at[2]!.y1 - at[0]!.y2 <= 4, JSON.stringify(at.map((n) => [n?.x1, n?.y1, n?.x2, n?.y2])));
  await open((await screen()).find(is("History of agenticloud")) ?? (await screen()).filter(is("History"))[1], `${theme}: History opens in the row`); await waitFor(has("Approved on"), 20);
  await page(`${theme}-1-history`, ["✓ Approved on Alex's phone", "✕ Refused on Alex's phone", "Hide history"]);
  await open((await screen()).find(is("Hide history of agenticloud")) ?? (await screen()).find(is("Hide history")), `${theme}: Hide history`);
  await swipe(); await page(`${theme}-1-linked-devices-scrolled`, ["Account", "Linked Devices", "Tablet", "Turn it on from that device.", "A device"]); for (let i = 0; i < 3; i++) { shell("input swipe 540 700 540 1700 250"); await pause(1); }
  await open((await find(is("Trust A laptop with a long name from its OS"))) ?? (await find(is("Trust"))), `${theme}: Trust opens its field`);
  shell("input keyevent KEYCODE_ESCAPE"); await page(`${theme}-2-trusting`, ["Account"]); await open(await find(is("Cancel")), `${theme}: Cancel`); for (let i = 0; i < 3; i++) { shell("input swipe 540 700 540 1700 250"); await pause(1); }
  await open(await word("Keychain"), `${theme}: Keychain`); await page(`${theme}-3-keychain`, ["SSH key", "Jive signs your commits and pushes with it.", "Copy", "Passkeys", "Google Password Manager", "Add a passkey", "Adding one asks for a passkey you already have."], ["Remove"]);
  await open(await word("Copy"), `${theme}: Copy`); check(`${theme}: it says Copied`, (await word("Copied")) !== undefined); await pause(6); shot(`${theme}-3-keychain-copied`); const key = (await screen()).flatMap((n) => n.words).find((w) => w.startsWith("ssh-ed25519 ")) ?? "no key";
  await open(await word("Organizations"), `${theme}: Organizations`); await waitFor(has("convex.cloud"), 40);
  await page(`${theme}-4-organization`, ["open-empires", "Hosting", "Managed", "Convex server", "This month", "Repositories"]);
  const selector = async () => (await screen()).find((n) => n.words.some((w) => /[▾▴]$/.test(w)) || (n.words.includes("open-empires") && n.y1 < 500));
  const shownMark = (await screen()).flatMap((n) => n.words).filter((w) => /[▾▴]/.test(w)); note(`${theme}: the selector reads ${shownMark.join(" | ")}`);
  await open(await selector(), `${theme}: the selector opens`); await waitFor(is("+ New"), 20);
  await page(`${theme}-5-selector-open`, ["✓ open-empires", "a-self-hosted-one", "jive-sh", "+ New"].map((w) => w.replace("✓ ", "")));
  await open((await screen()).find(is("a-self-hosted-one")), `${theme}: choose another`); await waitFor(has("convex.example.com"), 20);
  await page(`${theme}-5-self-hosted`, ["a-self-hosted-one", "Self-hosted", "None"]);
  await open((await screen()).find((n) => n.words.includes("a-self-hosted-one") && n.y1 < 500), `${theme}: the selector opens again`); await open(await word("+ New"), `${theme}: + New`); await waitFor(is("Create"), 20);
  await page(`${theme}-6-new-managed`, ["+ New", "Name", "Hosting", "Create"], ["New organization "]);
  await pasted(theme, key);
  await open((await screen()).find((n) => n.words.some((w) => w === "Self-hosted")), `${theme}: Self-hosted`); await waitFor(has("Admin key"), 20);
  await page(`${theme}-6-new-self-hosted`, ["Convex server address", "Admin key", "Create"]);
  await open((await screen()).find(is("Managed")), `${theme}: back to Managed`);
}
noCrash("b");
for (const theme of ["light", "dark"] as const) {
  stop(); await dark(theme === "dark"); shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`);
  check(`${theme}: the approval page draws`, (await waitFor(is("Sign in"), 60)) !== undefined); await page(`${theme}-7-approval`, ["Layout MacBook Pro", "⚠ Not trusted", "Toronto, Ontario, CA", "203.0.113.7", "Sign in", "Create an account"]);
}
noCrash("approval");
await dark(false); install("copy-z.apk"); stop(); launch(); await waitFor(is("Sign out"), 60); await page("light-8-no-insets", ["Account"]); noCrash("no-insets");
process.exit(failures === 0 ? 0 : 1);
