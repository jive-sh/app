/// <reference types="bun" />
import { mkdirSync, writeFileSync } from "node:fs";
import { crashEvidence } from "./crashAttribution";
// Usage: bun run.ts candidate  (two copies of the 0.5.0 APK holding the candidate's JavaScript, network off)
//        bun run.ts live       (the untouched 0.5.0 APK, network on, taking the update production offers)
const candidate = process.env.CANDIDATE;
if (!candidate) throw new Error("CANDIDATE is required");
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
/** Pastes into the form's Name, which takes 80 characters, and compares with the key the page showed. */
const pasted = async (theme: string, key: string) => { const field = () => /<node [^>]*class="android.widget.EditText"[^>]*\/?>/.exec(shell("uiautomator dump /sdcard/p.xml > /dev/null; cat /sdcard/p.xml"))?.[0] ?? ""; const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(field()); if (b === null) { check(theme + ": the Name field is found", false); return; } shell("input tap " + Math.round((+b[1]! + +b[3]!) / 2) + " " + Math.round((+b[2]! + +b[4]!) / 2)); await pause(2); shell("input keyevent 279"); await pause(3); const text = decode(/ text="([^"]*)"/.exec(field())?.[1] ?? ""); check(theme + ": what Copy put on the clipboard is the key", text.length > 40 && key.startsWith(text), text + " ; " + key); for (let i = 0; i < 90; i += 30) shell("input keyevent " + "67 ".repeat(30)); shell("input keyevent KEYCODE_ESCAPE"); await pause(2); };

const dark = async (on: boolean) => { shell(`cmd uimode night ${on ? "yes" : "no"}`); await pause(4); };
const dismiss = async () => { const w = (await screen()).find((n) => n.pkg !== PACKAGE && n.words.includes("Wait")); if (w !== undefined) { note("a System UI dialog was in the way"); await tap(w); } };
const word = async (w: string) => waitFor(is(w), 40);
const open = async (n: Node | undefined, what: string) => { check(what, await tap(n)); };
const top = async () => { for (let i = 0; i < 4; i++) { shell(`input swipe ${W / 2} ${Math.round(H * 0.35)} ${W / 2} ${Math.round(H * 0.8)} 200`); await pause(0.7); } };
const down = async () => { shell(`input swipe ${W / 2} ${Math.round(H * 0.75)} ${W / 2} ${Math.round(H * 0.4)} 300`); await pause(1.5); };
const findDown = async (m: (n: Node) => boolean) => { for (let i = 0; i < 9; i++) { const n = (await screen()).find((x) => m(x) && x.y2 - x.y1 > 20 && x.y2 < H - 130); if (n !== undefined) return n; await down(); } return undefined; };
let W = 1080, H = 2400, density = 420;
const dp = (px: number) => Math.round((px * 160) / density);
/** Nothing covered, nothing under the bars, no forbidden title, what must be there is; then a picture. */
async function page(name: string, required: ReadonlyArray<string>, absent: ReadonlyArray<string> = []) {
  await dismiss(); await pause(1);
  const all = await clear(name);
  for (const w of required) check(`${name}: shows ${w}`, all.some((n) => n.words.some((x) => x === w || x.startsWith(w))));
  for (const w of ["Jive", "Connect your integrations and ship.", "Machines", "Security key", "Phone approval", "Accounts", "Turn it on from that device.", "Try again", "couldn't", "reported near", ...absent]) check(`${name}: doesn't show ${w}`, !all.some((n) => n.words.includes(w)));
  const y = Math.min(...all.filter((n) => n.y2 > n.y1).map((n) => n.y1)); check(`${name}: nothing under the status bar`, y >= 63, String(y));
  shot(name);
}
/** Each strip fills the screen's width, its tabs in order without overlapping, and the second lies right under the first. */
async function strips(name: string, levels: ReadonlyArray<ReadonlyArray<string>>, gap: number) {
  const now = await screen();
  const rows: Array<Array<Node | undefined>> = [];
  for (const tabs of levels) {
    const floor = (rows.at(-1)?.[0]?.y2 ?? 0) - 2;
    rows.push(tabs.map((t) => now.filter((node) => is(t)(node) && node.y1 >= floor).sort((a, b) => a.y1 - b.y1)[0]));
  }
  const px = Math.ceil((gap * density) / 160) + 3;
  const good = rows.every((row) => row.every((n) => n !== undefined) && row[0]!.x1 <= px && row.at(-1)!.x2 >= W - px && row.every((n, i) => i === 0 || (n!.x1 >= row[i - 1]!.x2 - 2 && n!.x1 - row[i - 1]!.x2 <= 2 * px)))
    && rows.every((row, i) => i === 0 || (row[0]!.y1 >= rows[i - 1]![0]!.y2 - 2 && row[0]!.y1 - rows[i - 1]![0]!.y2 <= 2 * px));
  check(`${name}: the strips fill the width, tab by tab`, good, JSON.stringify(rows.map((row) => row.map((n) => n === undefined ? null : [dp(n.x1), dp(n.x2), dp(n.y1), dp(n.y2)]))));
}
const ORGANIZATION = [["Connectors", "Workflows", "Billing", "Users"]];
const SECTIONS = ["Account", "Organizations", "Community"];
const COMMUNITY = [SECTIONS, ["Workflows", "Feedback"]];
const FEEDBACK = [...COMMUNITY, ["Platform", "Workflows", "Connectors", "Abstractions"]];
const ACCOUNT = [SECTIONS, ["Sessions", "Keychain", "Preferences", "Profile"]];
const selector = async (name: string) => (await screen()).filter((n) => n.words.some((w) => w === name || w.startsWith(name + " "))).sort((a, b) => a.y1 - b.y1)[0];
const style = async (w: "Flat" | "Boxed", where: string) => { await open(await word("Account"), `${where}: Account`); await open(await word("Preferences"), `${where}: Preferences`); await open((await word(w)) ?? (await word(`✓ ${w}`)), `${where}: ${w}`); check(`${where}: ${w} is chosen`, (await waitFor(is(`✓ ${w}`), 20)) !== undefined); };
const size = async (w: number, h: number, d: number) => { W = w; H = h; density = d; shell(`wm size ${w}x${h}`); shell(`wm density ${d}`); await pause(6); };
const showUsername = async (name: string) => {
  await open(await word("Profile"), name + ": Profile");
  await word("Git email");
  await page(name + "-profile", ["Profile", "Username", "android-simple", "Git username", "Git email"], ["accounts:gitIdentity"]);
  const contents = await screen();
  const username = contents.find(is("Username"));
  const git = contents.find(is("Git username"));
  check(name + ": Username is above Git username", username !== undefined && git !== undefined && username.y1 < git.y1);
  await open(await word("Change username"), name + ": Change username");
  await page(name + "-username-edit", ["Username", "New username", "Save", "Cancel"]);
  await open(await word("Cancel"), name + ": cancel Username edit");
};

const sessionsMode = async (name: string, mode: "admin" | "plain" | "one") => {
  await open(await word("Keychain"), name + ": leave Sessions");
  shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?sessions=" + mode);
  await open(await word("Sessions"), name + ": open Sessions");
  await word("Log out");
  await top();
};
const sessionsPictures = async (name: string) => {
  await sessionsMode(name + " admin", "admin");
  await waitFor(has("Started "), 20);
  await page(name + "-sessions-admin", ["Sessions", "This device", "Session admin", "Log out", "Started ", "● Online now"], ["Linked Devices", "Remote approval", "Sign out"]);
  await open(await findDown(is("Forget agenticloud")), name + ": ask to forget a device");
  await findDown(is("Confirm forget agenticloud"));
  await page(name + "-sessions-confirm-forget", ["Sessions", "Forget agenticloud?", "Confirm forget agenticloud", "Cancel"]);
  await open(await findDown(is("Cancel")), name + ": close the confirmation");
  await sessionsMode(name + " plain", "plain");
  await page(name + "-sessions-plain", ["Sessions", "This device", "Session admin", "Log out"], ["Forget agenticloud", "Log out agenticloud"]);
  await sessionsMode(name + " single", "one");
  await page(name + "-sessions-single", ["Sessions", "This device", "Session admin", "Log out", "Started "], ["agenticloud"]);
  await sessionsMode(name + " restore", "admin");
};

const showCatalog = async (name: string, gap: number) => {
  const fixtures = [["empty", "No workflows"], ["one", "jive-agentic-workflow-assign-feedback"], ["many", "jive-agentic-workflow-build-package"], ["failed", "Offline"], ["long", "jive-agentic-workflow-annotate"]] as const;
  for (const [fixture, shown] of fixtures) {
    await open(await word("Account"), name + ": leave Community before " + fixture);
    shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?catalog=" + fixture);
    await open(await word("Community"), name + ": Community, " + fixture);
    await waitFor(has(shown), 25);
    await page(name + "-community-" + fixture, ["Community", "Workflows", "Feedback", shown]);
    if (fixture === "long") {
      await strips(name + "-community", COMMUNITY, gap);
    }
  }
  await open(await word("Feedback"), name + ": Feedback");
  await word("A public feedback post");
  await page(name + "-feedback-platform", ["Platform", "Workflows", "Connectors", "Abstractions", "A public feedback post", "Plain <b>text</b> with", "New post"], ["fixture-post"]);
  await strips(name + "-feedback", FEEDBACK, gap);
  await open(await word("Comments"), name + ": comments");
  await findDown(is("A public comment"));
  await page(name + "-feedback-comments", ["Feedback", "A public comment"]);
  await top();
  const workflowCategory = (await screen()).filter(is("Workflows")).sort((a, b) => a.y1 - b.y1).at(-1);
  await open(workflowCategory, name + ": Workflow feedback");
  await word("No posts");
  await page(name + "-feedback-empty", ["Platform", "Workflows", "Connectors", "Abstractions", "No posts"]);
  await open(await word("Connectors"), name + ": Connector feedback");
  await word("Offline");
  await page(name + "-feedback-offline", ["Feedback", "Connectors", "Offline"]);
  if (name.endsWith("-light-B")) {
    const before = shell("pidof " + PACKAGE);
    shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=feedback-online");
    check(name + ": the same open Feedback tab recovers after its subscription responds",
      (await waitFor(is("No posts"), 15)) !== undefined && shell("pidof " + PACKAGE) === before);
    await page(name + "-feedback-recovered", ["Feedback", "Connectors", "No posts"]);
  }
  await open(await word("Abstractions"), name + ": Abstraction feedback");
  if (name.endsWith("-light-B")) shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=feedback-offline");
  await word("A long plain-text post");
  await page(name + "-feedback-long", ["Feedback", "Abstractions", "A long plain-text post"]);
  await open(await word("Account"), name + ": return to Sessions");
};

const categoryLabels = ["Backend host", "Git host", "Package registry", "Task board"];
const lastNew = async () => (await screen()).filter(is("+ New")).sort((a, b) => a.y1 - b.y1).at(-1);
const selectCategory = async (category: string, name: string, available = false) => {
  const current = (await screen()).filter((node) => categoryLabels.some((label) => is(label)(node))).sort((a, b) => a.y1 - b.y1)[0];
  if (current !== undefined && is(category)(current)) return;
  await open(current ?? await word("+ New"), name + ": choose connector category");
  if (available) await open(await lastNew(), name + ": + New category");
  await open(await word(category), name + ": " + category);
};
const selectGitHubConnector = async (name: string) => {
  await selectCategory("Git host", name, !githubConnectedInHarness);
  if ((await screen()).some(is("GitHub"))) return;
  await open(await word("+ New"), name + ": connector dropdown");
  await open(await lastNew(), name + ": + New connector");
  await open(await word("GitHub"), name + ": GitHub");
};
let githubConnectedInHarness = false;

const connectorPictures = async (at: string) => {
  await word("Package registry");
  await page(at + "-5-connectors", ["open-empires", "Connectors", "Billing", "Package registry", "npm", "fixture-npm", "@example/one-package"], ["hidden-npm-id", "open-empires/open-empires-organization"]);
  await open(await word("Package registry"), at + ": installed categories");
  await page(at + "-5-categories", ["Package registry", "+ New"], ["Git host", "Task board"]);
  await open(await lastNew(), at + ": available categories");
  await page(at + "-5-new-category", ["Backend host", "Git host", "Task board"]);
  await open(await word("Backend host"), at + ": Backend host");
  await page(at + "-5-empty-category", ["Backend host", "None yet"], ["Jira", "Connect GitHub"]);
  await selectCategory("Task board", at, true);
  await open(await word("+ New"), at + ": connector dropdown");
  await open(await lastNew(), at + ": + New connector");
  await open(await word("Jira"), at + ": Jira");
  await word("Extension only");
  await page(at + "-5-jira", ["Task board", "Jira", "Extension only"], ["Connect Jira"]);
  await selectGitHubConnector(at);
  const connect = await waitFor((node) => node.words.includes("Connect GitHub") || node.words.includes("Connect"), 20);
  await open(connect, at + ": Connect GitHub");
  await word("TEST-CODE");
  await page(at + "-5-github-code", ["GitHub code", "TEST-CODE", "Copy", "Open GitHub", "Cancel"], ["fixture-request"]);
  await selectCategory("Package registry", at);
  await word("@example/one-package");
  await selectCategory("Git host", at, true);
  await word("TEST-CODE");
  await page(at + "-5-github-code-returned", ["GitHub code", "TEST-CODE", "Copy", "Open GitHub", "Cancel"]);
  await open(await word("Cancel"), at + ": cancel GitHub sign-in");
};

await cutNetwork(); adb("logcat", "-c");
// Prove the same gate detects a real package crash on this emulator before testing the candidate's normal behavior.
install("copy-a.apk"); stop(); shell(`pm clear ${PACKAGE}`); launch();
check("crash proof: the app starts", (await waitFor(is("Create an account"), 90)) !== undefined);
adb("logcat", "-c");
shell(`am crash ${PACKAGE}`); await pause(5);
const injectedLog = adb("logcat", "-d", "-v", "threadtime").text;
writeFileSync("out/injected-app-crash.logcat.txt", injectedLog);
const injected = crashEvidence(injectedLog, PACKAGE);
writeFileSync("out/injected-app-crash.crashes.json", JSON.stringify(injected, null, 2));
check("crash proof: the gate rejects an actual application-package crash", injected.some((event) => event.attribution === "application" && event.fails && event.line.includes("FATAL EXCEPTION")), JSON.stringify(injected));
stop(); adb("logcat", "-c");
if (failures > 0) process.exit(1);
const only = process.argv[2];
for (const s of [{ name: "412x915", w: 1080, h: 2400, d: 420 }, { name: "360x640", w: 1080, h: 1920, d: 480 }]) {
  if (only !== undefined && only !== "redesign" && only !== s.name) continue;
  await size(s.w, s.h, s.d); note(`${s.name}: ${shell("wm size").replace(/\n/g, " ")} ${shell("wm density").replace(/\n/g, " ")}, so ${dp(W)}x${dp(H)} dp`);
  await dark(false); install("copy-a.apk"); stop(); shell(`pm clear ${PACKAGE}`); launch(); await waitFor(is("Create an account"), 90);
  for (const theme of ["light", "dark"] as const) { await dark(theme === "dark"); await page(`${s.name}-${theme}-B-0-signed-out`, ["Create an account", "Sign in", candidate + " ·"], ["Account", "Organizations", "Community", "Sessions", "Keychain", "Preferences", "Appearance", "System", "Light", "Dark"]); }
  noCrash(`${s.name}-a`); install("copy-b.apk"); stop(); await dark(false); launch();
  check(`${s.name}: signed in, Sessions draws`, (await waitFor(is("This device"), 90)) !== undefined);
  await open(await word("Preferences"), s.name + ": open Preferences before the remote change");
  await word("✓ System");
  shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?remoteAppearance=dark");
  check(s.name + ": an open Preferences page applies the subscribed appearance change", (await waitFor(is("✓ Dark"), 15)) !== undefined);
  await page(s.name + "-subscribed-preferences", ["Preferences", "Appearance", "✓ Dark"]);
  shell("am start -W -n " + PACKAGE + "/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?remoteAppearance=system");
  check(s.name + ": a second subscribed change restores System", (await waitFor(is("✓ System"), 15)) !== undefined);
  for (const theme of ["light", "dark"] as const) {
    const at = `${s.name}-${theme}`; await dark(theme === "dark");
    await style("Flat", at); await page(`${at}-B-4-preferences`, ["Tab style", "✓ Flat", "Boxed", "Appearance", "✓ System", "Light", "Dark"], ["Username", "android-simple", "Change username", "Change"]);
    await showUsername(`${at}-B`);
    await strips(`${at}-B-profile`, ACCOUNT, 0);
    await sessionsPictures(at + "-B");
    await showCatalog(at + "-B", 0);
    await open(await word("Sessions"), `${at}: Sessions`); await word("This device"); await top();
    await page(`${at}-B-1-linked-devices`, ["Sessions", "Keychain", "Preferences", "This device", "Alex's phone", "● Online now", "Session admin", "Rename", "History", "Log out"], ["Appearance", "Signed in as android-simple"]);
    await strips(`${at}-B`, ACCOUNT, 0);
    await open(await findDown(is("History of agenticloud")) ?? await findDown((n) => n.words.includes("History")), `${at}: History opens in the row`); await waitFor(has("Approved on"), 20);
    for (let i = 0; i < 4 && (await screen()).find(has("Expired")) === undefined; i++) await down();
    await page(`${at}-B-2-history`, ["✓ Approved on Alex's phone", "✕ Refused on Alex's phone"]); check(`${at}: an unnamed place isn't shown`, (await screen()).flatMap((n) => n.words).every((w) => !w.includes("reported near") && !w.includes("43.7")));
    await open(await findDown(is("Hide history of agenticloud")) ?? await (async () => { await top(); return findDown((n) => n.words.includes("Hide history")); })(), `${at}: Hide history`);
    for (let i = 0; i < 5; i++) await down(); await page(`${at}-B-1-linked-devices-end`, ["Sessions", "unknown"]); await top();
    await open(await findDown(is("Trust A laptop with a long name from its OS")) ?? await findDown(is("Trust")), `${at}: Trust opens its field`); await pause(2); shell("input keyevent KEYCODE_ESCAPE"); await page(`${at}-B-2-trusting`, ["Account"]);
    await open(await findDown(is("Cancel")), `${at}: Cancel`); await top();
    await open(await word("Keychain"), `${at}: Keychain`); await word("SSH key"); await page(`${at}-B-3-keychain`, ["SSH key", "Copy", "Passkeys", "Google Password Manager"]);
    const key = (await screen()).flatMap((n) => n.words).find((w) => w.startsWith("ssh-ed25519 ")) ?? "no key"; await open(await word("Copy"), `${at}: Copy`); check(`${at}: it says Copied`, (await word("Copied")) !== undefined);
    check(`${at}: Add a passkey is reachable`, (await findDown(is("Add a passkey"))) !== undefined); await down(); shot(`${at}-B-3-keychain-end`); await top();
    await open(await word("Organizations"), at + ": Organizations");
    await connectorPictures(at + "-B");
    await strips(at + "-B-organization", ORGANIZATION, 0);
    await open(await word("Workflows"), at + ": Workflows"); await word("skill-refinement"); await page(at + "-B-5-workflows", ["Workflows", "skill-refinement", "2 running"]);
    await open(await word("Users"), at + ": Users"); await word("You"); await page(at + "-B-5-users", ["Users", "android-simple", "You", "Owner", "Username", "Role", "Add"], ["Make member", "Remove"]);
    await open(await word("Billing"), `${at}: Billing`); await waitFor(has("123,456,789"), 40); await page(`${at}-B-5-billing`, ["Hosting", "Managed", "This month", "Action compute, Convex", "12,345.678 GB-hours", "$12,345.68"], ["functionCalls", "Convex server"]); await findDown(is("Prices")); await page(`${at}-B-5-billing-end`, ["123,456,789", "Query and mutation compute", "Prices"]); await top();
    await open(await waitFor(has("Zero usage"), 20), at + ": expand zero usage");
    await page(at + "-B-5-zero-usage", ["Zero usage", "Data egress", "0 GB"]);
    await top();
    await open(await selector("open-empires"), `${at}: the selector opens`); await word("+ New"); await page(`${at}-B-6-selector-open`, ["a-self-hosted-one", "jive-sh", "+ New"]);
    await open((await screen()).find(is("a-self-hosted-one")), `${at}: choose another`); await waitFor(is("Self-hosted"), 20); await page(`${at}-B-5-self-hosted`, ["a-self-hosted-one", "Hosting", "Self-hosted"]); await open(await word("Connectors"), `${at}: Connectors`); await selectCategory("Task board", at, true); await page(`${at}-B-5-no-repositories`, ["Task board", "None yet"]);
    await open(await selector("a-self-hosted-one"), `${at}: the selector opens for jive-sh`); await open((await screen()).find(is("jive-sh")), `${at}: choose jive-sh`); await open(await word("Billing"), `${at}: its billing`); await waitFor(is("unknown"), 20); await page(`${at}-B-5-billing-unknown`, ["Hosting", "Usage", "unknown"]); await open(await selector("jive-sh"), `${at}: the selector opens for a-self-hosted-one`); await open((await screen()).find(is("a-self-hosted-one")), `${at}: choose a-self-hosted-one`); await waitFor(is("Self-hosted"), 20);
    await open(await selector("a-self-hosted-one"), `${at}: the selector opens again`); await open(await word("+ New"), `${at}: + New`); await word("Create"); await page(`${at}-B-7-new-managed`, ["+ New", "Name", "Hosting", "Create"]);
    await pasted(at, key); await open((await screen()).find((n) => n.words.some((w) => w === "Self-hosted")), `${at}: Self-hosted`); await waitFor(has("Admin key"), 20); await page(`${at}-B-7-new-self-hosted`, ["Server address", "Admin key"]);
    await open((await screen()).find(is("Managed")), `${at}: back to Managed`);
    await style("Boxed", at); await page(`${at}-A-4-preferences`, ["Tab style", "Flat", "✓ Boxed", "Preferences"], ["Username", "android-simple", "Change username", "Change"]); await strips(`${at}-A-preferences`, ACCOUNT, 8);
    await showUsername(`${at}-A`);
    await strips(`${at}-A-profile`, ACCOUNT, 8);
    await sessionsPictures(at + "-A");
    await showCatalog(at + "-A", 8);
    await open(await word("Sessions"), `${at}: Sessions, boxed`); await word("This device"); await page(`${at}-A-1-linked-devices`, ["Sessions", "Keychain", "Preferences", "This device"]); await strips(`${at}-A-linked-devices`, ACCOUNT, 8);
    await open(await word("Keychain"), `${at}: Keychain, boxed`); await word("SSH key"); await page(`${at}-A-3-keychain`, ["SSH key"]); await strips(`${at}-A-keychain`, ACCOUNT, 8);
    await open(await word("Organizations"), `${at}: Organizations, boxed`); await connectorPictures(at + "-A"); await page(`${at}-A-5-connectors`, ["open-empires"]); await strips(`${at}-A-organization`, ORGANIZATION, 8); await open(await word("Billing"), `${at}: Billing, boxed`); await waitFor(has("123,456,789"), 40); await page(`${at}-A-5-billing`, ["Hosting", "Managed"]); await open(await selector("open-empires"), `${at}: the selector opens, boxed`); await word("+ New"); await page(`${at}-A-6-selector-open`, ["+ New"]);
    await open((await screen()).find(is("+ New")), `${at}: + New, boxed`); await word("Create");
    if (theme === "dark") { stop(); launch(); await word("This device"); await pause(2); await strips(`${at}-A: after a relaunch, still boxed`, ACCOUNT, 8); await page(`${at}-A-9-relaunched`, ["This device"]); }
    noCrash(`${at}-b`);
  }
  await style("Flat", s.name);
  // Forms above the keyboard: each field in turn with the keyboard open, then Create, on the form and on the approval page.
  shell("settings put secure show_ime_with_hard_keyboard 1"); await dark(false);
  // Android words the keyboard's window differently by version, so it is read three ways, the last from the picture itself.
  let imeNoted = false;
  const imeTop = (): number | undefined => {
    if (!shell("dumpsys input_method | grep -m1 mInputShown").includes("mInputShown=true")) return undefined;
    const all = shell("dumpsys window");
    const source = all.split("\n").find((l) => /type=ime/.test(l) && /visible=true/.test(l) && /frame=\[/.test(l));
    const byInsets = source === undefined ? undefined : /frame=\[-?\d+,\s*(-?\d+)\]/.exec(source)?.[1];
    const at = all.indexOf("InputMethod}"); const byRegion = at < 0 ? undefined : /touchable region=SkRegion\(\(\d+,(\d+),/.exec(all.slice(at, at + 6000))?.[1];
    const raw = Buffer.from(adb("exec-out", "screencap").bytes); const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), o = raw.length - w * h * 4;
    const pixel = (x: number, y: number) => raw.readUInt32LE(o + (y * w + x) * 4); let y = Math.round(h * 0.8); const key = pixel(w - 3, y); while (y > 0 && pixel(w - 3, y - 1) === key) y--;
    if (!imeNoted) { imeNoted = true; note(`keyboard: insets ${byInsets}, region ${byRegion}, picture ${y}, ${(source ?? "no ime source").trim().slice(0, 160)}`); }
    return y < h * 0.75 ? y : undefined;
  };
  const focused = () => { const x = shell("uiautomator dump /sdcard/k.xml > /dev/null; cat /sdcard/k.xml"); const m = /<node [^>]*class="android.widget.EditText"[^>]*focused="true"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(x); return m === null ? undefined : { y1: +m[2]!, y2: +m[4]! }; };
  const fieldCheck = (what: string, top: number | undefined) => { const b = focused(); check(`${s.name}: ${what}: the keyboard is open and the whole field is above it`, top !== undefined && b !== undefined && b.y2 - b.y1 > 40 && b.y2 <= top, JSON.stringify({ b, top })); };
  await open(await word("Organizations"), `${s.name}: Organizations, keyboard`); await word("Package registry"); await open(await selector("open-empires"), `${s.name}: selector, keyboard`); await open(await word("+ New"), `${s.name}: + New, keyboard`); await word("Create");
  await open((await screen()).find((n) => n.words.some((w) => w === "Self-hosted")), `${s.name}: Self-hosted, keyboard`); await waitFor(has("Admin key"), 20);
  for (const [i, label] of ["Name", "Server address", "Admin key"].entries()) {
    let at: Node | undefined; for (let k = 0; k < 6 && at === undefined; k++) { const top = imeTop() ?? H - 130; at = (await screen()).filter((n) => n.words.some((w) => w === label || (label === "Server address" && w === "https://"))).sort((a, b) => (b.y2 - b.y1) - (a.y2 - a.y1)).find((n) => n.y2 - n.y1 > 60 && n.y2 <= top); if (at === undefined) { shell(`input swipe ${W / 2} ${Math.round(top * 0.85)} ${W / 2} ${Math.round(top * 0.55)} 300`); await pause(1.5); } }
    await open(at, `${s.name}: ${label} can be pressed with the keyboard ${i === 0 ? "closed" : "open"}`); await pause(2); shell(`input text 'typed${i}'`); await pause(2); fieldCheck(label, imeTop()); shot(`${s.name}-K-${label.replace(/ /g, "-")}`);
  }
  const keys = imeTop() ?? 0; let create: Node | undefined; for (let k = 0; k < 6 && create === undefined; k++) { create = (await screen()).find((n) => n.words.includes("Create") && n.y2 - n.y1 > 40 && n.y2 <= keys); if (create === undefined) { shell(`input swipe ${W / 2} ${Math.round(keys * 0.9)} ${W / 2} ${Math.round(keys * 0.5)} 300`); await pause(1.5); } }
  check(`${s.name}: Create scrolls above the open keyboard`, create !== undefined && imeTop() !== undefined, JSON.stringify({ create: create === undefined ? null : [create.y1, create.y2], keys })); shot(`${s.name}-K-Create`);
  shell("input keyevent KEYCODE_BACK"); await pause(2); noCrash(`${s.name}-keyboard`);
  stop(); shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`); await waitFor(is("Approve"), 60);
  await open(await findDown((n) => n.words.includes("Trust this machine") && n.x2 - n.x1 < W / 2), `${s.name}: Trust this machine is ticked`); await pause(1);
  await open((await screen()).filter((n) => n.words.some((w) => w === "Nickname" || w === "Layout MacBook Pro") && n.y2 - n.y1 > 60).sort((a, b) => b.y1 - a.y1)[0], `${s.name}: the nickname field`); await pause(3); fieldCheck("the approval page's nickname", imeTop()); shot(`${s.name}-K-approval`);
  shell("settings put secure show_ime_with_hard_keyboard 0"); stop(); launch(); await word("This device");
  // Every theme, in light and dark: the picker, the rows, and that the choice outlives the process.
  const names = ["Slate", "Paper", "Terminal", "Bloom", "Bold", "Ink"];
  const raw = () => { const r = Buffer.from(adb("exec-out", "screencap").bytes); const w = r.readUInt32LE(0), h = r.readUInt32LE(4), o = r.length - w * h * 4; const n = new Map<string, number>(); for (let p = o; p + 3 < r.length; p += 388) { const c = `${r[p]},${r[p + 1]},${r[p + 2]}`; n.set(c, (n.get(c) ?? 0) + 1); } return [...n].sort((x, y) => y[1] - x[1])[0]![0]; };
  for (const theme of ["light", "dark"] as const) {
    await dark(theme === "dark"); const seen = new Set<string>();
    for (const look of names) {
      await open(await word("Account"), `${s.name}-${theme}-${look}: Account`); await open(await word("Preferences"), `${s.name}-${theme}-${look}: Preferences`); await word("Tab style");
      await open(await findDown((n) => n.words.includes(look) || n.words.includes("✓ " + look)), `${s.name}-${theme}-${look}: chosen`);
      check(`${s.name}-${theme}-${look}: it is marked in words`, (await findDown(is("✓ " + look)) ?? await waitFor(is("✓ " + look), 5)) !== undefined); await top();
      await page(`${s.name}-${theme}-T-${look}-preferences`, ["Preferences", "Tab style", "Appearance"]); await strips(`${s.name}-${theme}-${look}`, ACCOUNT, 0); seen.add(raw());
      await open(await word("Sessions"), `${s.name}-${theme}-${look}: Sessions`); await word("This device"); await page(`${s.name}-${theme}-T-${look}-devices`, ["This device", "agenticloud", "✓ Trusted", "● Online now"]);
      if (look === "Terminal") { const before = raw(); stop(); launch(); await word("This device"); await pause(2); check(`${s.name}-${theme}-${look}: after a relaunch, still that theme`, raw() === before, `${before} → ${raw()}`); }
      if (look === "Paper") { await open(await word("Organizations"), `${s.name}-${theme}-${look}: Organizations`); await word("Package registry"); await open(await word("Billing"), `${s.name}-${theme}-${look}: Billing`); await waitFor(has("123,456,789"), 40); await page(`${s.name}-${theme}-T-${look}-organization`, ["Hosting", "Managed"]); }
    }
    check(`${s.name}-${theme}: the themes' pages differ`, seen.size >= 5, [...seen].join(" ")); noCrash(`${s.name}-${theme}-themes`);
  }
  for (const theme of ["light", "dark"] as const) {
    stop(); await dark(theme === "dark"); shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`);
    check(`${s.name}-${theme}: the approval page draws`, (await waitFor(is("Approve"), 60)) !== undefined); await page(`${s.name}-${theme}-B-8-approval`, ["Approve Sign-In?", "jive version", "device", "Layout MacBook Pro", "trust", "⚠ Not trusted", "location (unverified)", "Toronto, Ontario, CA", "IP address (unverified)", "203.0.113.7", "time", "unknown", "asked by", "Approve", "Refuse"], ["A program asks to sign in to your Jive account", "Create an account", "Turn it on from that device."]);
  }
  await dark(false); install("copy-z.apk"); stop(); launch(); await word("This device"); await page(`${s.name}-light-B-9-no-insets`, ["Account", "Sessions"]); noCrash(`${s.name}-no-insets`);
  install("copy-b.apk"); stop(); launch(); await word("This device");
  await open(await word("Organizations"), `${s.name}: open GitHub before going to the background`);
  await selectGitHubConnector(s.name);
  await open(await waitFor((node) => node.words.includes("Connect GitHub") || node.words.includes("Connect"), 20), `${s.name}: start one GitHub device request`);
  await word("TEST-CODE");
  shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=github-resume`);
  await pause(2); shell("input keyevent KEYCODE_HOME"); await pause(3); launch();
  await word("Offline");
  await page(`${s.name}-github-offline`, ["Offline", "TEST-CODE", "Open GitHub", "Cancel"], ["Signed out"]);
  shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=github-approved`);
  await pause(2); shell("input keyevent KEYCODE_HOME"); await pause(3); launch();
  check(`${s.name}: the same request connects after a successful return`, (await waitFor(has("fixture-github"), 30)) !== undefined);
  githubConnectedInHarness = true;
  await page(s.name + "-github-reconnected", ["● Connected", "fixture-github", "open-empires/open-empires-organization"], ["TEST-CODE", "Offline"]);
  noCrash(`${s.name}-github-resume`);

  await open(await word("Account"), `${s.name}: close Organizations before changing memberships`);
  shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=no-organizations`);
  await pause(2);
  await open(await word("Organizations"), `${s.name}: open Organizations with no memberships`);
  await word("Create");
  await page(`${s.name}-no-organizations`, ["Organizations", "Create"], ["open-empires", "Connectors"]);

  await open(await word("Account"), `${s.name}: open Account before the session ends`);
  await open(await word("Preferences"), `${s.name}: open Preferences before the session ends`);
  await open(await word("Dark"), `${s.name}: choose Dark while the Android system is Light`);
  await word("✓ Dark");
  await open(await word("Keychain"), `${s.name}: open Keychain before the session ends`);
  await word("SSH key");
  shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/?fixture=expire`);
  await pause(2);
  shell("input keyevent KEYCODE_HOME"); await pause(3); launch();
  await word("Sign in");
  await page(`${s.name}-session-ended-in-background`, ["Create an account", "Sign in", candidate + " ·"], ["Account", "Organizations", "SSH key", "Signed out", "Appearance"]);
  check(`${s.name}: signed out follows the Light system despite the account's Dark choice`, raw() === "255,255,255", raw());
  stop(); launch(); await word("Sign in");
  await page(`${s.name}-session-ended-relaunched`, ["Create an account", "Sign in"], ["Account", "Organizations", "Signed out"]);
  noCrash(`${s.name}-session-ended`);
}
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
