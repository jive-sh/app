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
  const bad = log.split("\n").filter((l) => /FATAL EXCEPTION|Fatal signal|E ReactNativeJS|JavascriptException|UnsatisfiedLink|Invariant Violation/.test(l) && !/ART : |: Verification of /.test(l));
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
async function tabsCheck(where: string) {
  check(`${where}: the account page draws`, (await waitFor(is("Create an account"), 90)) !== undefined);
  await clear(`${where}-account`); const now = await screen(); shot(`${where}-account`);
  const a = now.find(is("Accounts")), o = now.find(is("Organizations"));
  check(`${where}: Accounts and Organizations are side by side at the top`, a !== undefined && o !== undefined && Math.abs(a.y1 - o.y1) < 4 && a.x2 <= o.x1 + 2 && a.y1 < 500, JSON.stringify({ a, o }));
  check(`${where}: the Organizations tab opens`, await tap(o) && (await waitFor(has("Sign in again"), 30)) !== undefined); shot(`${where}-organizations`);
  check(`${where}: the Accounts tab opens again`, await tap((await screen()).find(is("Accounts"))) && (await waitFor(is("Create an account"), 30)) !== undefined);
  const line = await versionLine(); shot(`${where}-version-line`); note(`${where}: ${line}`);
  return line;
}
/** Where the top tab starts, and where the status bar ends, in pixels. */
async function tabsTop() { const n = await waitFor((x) => x.words.some((w) => w === "Accounts" || w === "Account" || w === "Create an account"), 60); const first = (await screen()).filter((x) => x.pkg === PACKAGE && x.words.length > 0).sort((p, q) => p.y1 - q.y1)[0]; const bar = /statusBars[^\n]*?frame=\[0,0\]\[\d+,(\d+)\]/.exec(shell("dumpsys window | grep -m3 -i 'type=statusBars'"))?.[1]; return { found: n !== undefined, top: first === undefined ? -1 : first.y1, bar: bar === undefined ? 63 : +bar }; }
if (mode === "nokill") {
  const line = async () => (await screen()).flatMap((n) => n.words).find((w) => w.includes("· runtime ")) ?? "";
  const dismiss = async () => { const w = (await screen()).find(is("Wait")); if (w !== undefined) { note("a System UI dialog was in the way"); await tap(w); } };
  const before = process.env["OFFERED_UPDATE"]!; adb("logcat", "-c"); install("old.apk");
  let at = ""; for (let i = 0; i < 8 && !at.includes(before); i++) { stop(); launch(); await waitFor(has("Appearance"), 90); await dismiss(); await pause(15); at = await line(); }
  check("no-kill: the untouched APK starts on what production offered", at.includes(before), at); const pid = shell(`pidof ${PACKAGE}`); adb("logcat", "-c");
  let last = at, returns = 0; const deadline = Date.now() + 55 * 60 * 1000;
  while (Date.now() < deadline) {
    shell("input keyevent KEYCODE_HOME"); await pause(12); shell("rm -f /sdcard/r.mp4");
    const film = Bun.spawn(["adb", "shell", "screenrecord", "--time-limit", "28", "--size", "540x1200", "--bit-rate", "4000000", "/sdcard/r.mp4"], { stdout: "ignore", stderr: "ignore" }); await pause(1.5);
    shell(`am start -n ${PACKAGE}/.MainActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`); returns++; await film.exited; await pause(2);
    last = await line(); if (last === "") await dismiss(); note(`return ${returns}: ${last.replace(/update ([0-9a-f]{8})[0-9a-f-]*, published [^·]*/, "update $1… ")}`);
    if (last !== "" && !last.includes(before)) break;
  }
  adb("pull", "/sdcard/r.mp4", "out/nokill.mp4"); shot("nokill-end"); const log = adb("logcat", "-d", "-v", "threadtime").text; writeFileSync("out/nokill.logcat.txt", log);
  const events = log.split("\n").filter((l) => /dev\.expo\.updates/.test(l) && /state change: (Check|CheckCompleteAvailable|Download|DownloadCompleteWithUpdate|Restart|CheckError)\b/.test(l)).map((l) => `${l.slice(6, 18)} ${/state change: (\w+)/.exec(l)![1]}`); note("the last events: " + events.slice(-8).join(", "));
  check("no-kill: it runs the newer version, only backgrounded and brought back", last.includes("update ") && !last.includes(before), last);
  check("no-kill: the same process throughout", shell(`pidof ${PACKAGE}`) === pid, `${pid} → ${shell(`pidof ${PACKAGE}`)}`);
  check("no-kill: exactly one restart", events.filter((e) => e.endsWith(" Restart")).length === 1, events.filter((e) => e.endsWith(" Restart")).join(", "));
  noCrash("nokill"); await tap((await screen()).find(is("Organizations"))); check("no-kill: it works after the restart", (await waitFor(has("Sign in again"), 20)) !== undefined);
  const raw = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", "out/nokill.mp4", "-vf", "fps=20,crop=iw:ih*0.84:0:ih*0.08,scale=54:100", "-pix_fmt", "gray", "-f", "rawvideo", "-"], { stdout: "pipe", maxBuffer: 1 << 28 }).stdout; const size = 5400, frames = Math.floor(raw.length / size); const plain: Array<number> = [];
  for (let f = 0; f < frames; f++) { let lo = 255, hi = 0; for (let i = f * size; i < (f + 1) * size; i++) { lo = Math.min(lo, raw[i]!); hi = Math.max(hi, raw[i]!); } if (hi - lo < 14) plain.push(f); }
  note(`the film: ${frames} pictures at 20 a second; plain ones at ${plain.map((f) => (f / 20).toFixed(2)).join(" ") || "none"} s`); Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-i", "out/nokill.mp4", "-vf", "fps=4,scale=180:-1,tile=14x8", "-frames:v", "1", "out/nokill-film.png"]);
} else if (mode === "update") {
  const net = async (on: boolean) => { shell(`cmd connectivity airplane-mode ${on ? "disable" : "enable"}`); shell(`svc wifi ${on ? "enable" : "disable"}`); shell(`svc data ${on ? "enable" : "disable"}`); for (let i = 0; i < 40; i++) { const up = /1 received| 0% packet loss/.test(shell("ping -c 1 -W 2 10.0.2.2")) && /\d+ms|1 received/.test(shell("ping -c 1 -W 2 u.expo.dev")) || shell("dumpsys connectivity | grep -c 'VALIDATED'") !== "0"; if (up === on) break; await pause(2); } await pause(on ? 4 : 2); };
  const dismiss = async () => { const w = (await screen()).find(is("Wait")); if (w !== undefined) { note("a System UI dialog was in the way"); await tap(w); } };
  const line = async () => (await screen()).flatMap((n) => n.words).find((w) => w.includes("· runtime ")) ?? "";
  const until = async (m: (l: string) => boolean, seconds: number) => { const end = Date.now() + seconds * 1000; let last = ""; const seen: Array<string> = []; for (;;) { const l = await line(); if (l !== "" && l !== last) { last = l; seen.push(l.replace(/update [0-9a-f-]{36}, published [^·]*/, (u) => u.slice(0, 15) + "… ")); } if (m(l) || Date.now() > end) return { line: l, seen }; await pause(1); } };
  const pid = () => shell(`pidof ${PACKAGE}`);
  const offered = process.env["OFFERED_UPDATE"]!; note(`production offers ${offered}`);
  const front = () => shell(`am start -n ${PACKAGE}/.MainActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`);
  const home = async () => { shell("input keyevent KEYCODE_HOME"); await pause(3); };
  const restarts = () => { const l = adb("logcat", "-d", "-v", "threadtime").text; return l.split("\n").filter((x) => /dev\.expo\.updates/.test(x) && /state change: Restart/.test(x)).length; };
  // Offline first: nothing to find, and the app works.
  await net(false); adb("logcat", "-c"); install("old-a.apk"); launch(); await waitFor(is("Create an account"), 90); await dismiss();
  const off = await until((l) => l.includes("could not check"), 60); shot("u-offline"); check("offline: the line says the check failed and why", off.line.includes("Jive " + process.env["CANDIDATE"]) && /could not check for a new version: .+/.test(off.line), off.line); note(`offline said: ${off.seen.join(" → ")}`);
  check("offline: the app works", await tap((await screen()).find(is("Organizations"))) && (await waitFor(has("Sign in again"), 20)) !== undefined && await tap((await screen()).find(is("Accounts")))); await clear("u-offline"); noCrash("u-offline");
  // Back online, only by going home and coming back.
  const offlinePid = pid(); await home(); await net(true); front();
  const came = await until((l) => l.includes(offered), 90); shot("u-foreground"); check("home and back: it checks, downloads and runs the newest, with no kill", came.line.includes(offered) && pid() === offlinePid, `pid ${offlinePid} → ${pid()}; ${came.seen.join(" → ")}`);
  check("home and back: exactly one restart", restarts() === 1, String(restarts())); noCrash("u-foreground");
  // Cold start, all in one launch, with pictures taken throughout.
  stop(); shell(`pm clear ${PACKAGE}`); adb("logcat", "-c"); const started = Date.now(); launch(); const coldPid = pid();
  let frames = 0, plain = 0, done = 0; for (let i = 0; i < 70; i++) { const raw = Buffer.from(adb("exec-out", "screencap").bytes); if (raw.length > 1000) { frames++; const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), s = raw.length - w * h * 4; const colours = new Set<number>(); for (let p = s + w * 4 * 200; p < s + w * 4 * (h - 200); p += 4 * 53) colours.add(raw.readUInt32LE(p)); if (colours.size <= 1) { plain++; note(`one plain colour at ${Date.now() - started} ms`); } if (i % 6 === 0) writeFileSync(`out/u-cold-${String(i).padStart(2, "0")}.png`, adb("exec-out", "screencap", "-p").bytes); } if (i > 4 && i % 4 === 0 && (await line()).includes(offered)) { done = Date.now() - started; break; } }
  await dismiss(); const cold = await until((l) => l.includes(offered), 60); if (done === 0) done = Date.now() - started; shot("u-cold-end");
  check("cold start: that same launch ends on the newest version", cold.line.includes(offered) && pid() === coldPid, `${done} ms on this emulator, pid ${coldPid} → ${pid()}; ${cold.line}`);
  note(`cold start: ${frames} pictures, ${plain} of one plain colour`); check("cold start: exactly one restart", restarts() === 1, String(restarts())); noCrash("u-cold");
  stop(); launch(); await waitFor(is("Create an account"), 60); await pause(20); check("the launch after that restarts nothing", restarts() === 0 && (await line()).includes(offered), `${restarts()} ; ${await line()}`);
  // A form with text holds it; emptying the form lets it go.
  stop(); shell(`pm uninstall ${PACKAGE}`); await net(false); install("old-b.apk"); launch(); await waitFor(is("Sign out"), 90); await dismiss(); adb("logcat", "-c");
  await tap((await screen()).find(is("Organizations"))); await tap(await waitFor(is("+ New"), 40)); const name = await waitFor((n) => n.words.some((w) => w === "Name") && n.y2 - n.y1 > 60, 30); await tap(name); shell("input text held"); await pause(2); shell("input keyevent 111"); await pause(2);
  const formPid = pid(); await net(true); await home(); front(); const held = await until((l) => l.includes("a new version is ready"), 90); shot("u-form-held"); check("a form with text: it downloads, says it is waiting, and doesn't restart", held.line.includes("Jive " + process.env["CANDIDATE"]) && held.line.includes("a new version is ready"), held.seen.join(" → "));
  for (let i = 0; i < 3; i++) { await home(); front(); await pause(12); } const still = (await screen()).some((n) => n.words.includes("held")); check("a form with text: still there after three returns and 36 more seconds, no restart", still && restarts() === 0 && pid() === formPid, `${still} ${restarts()}`); await clear("u-form-held");
  await tap((await screen()).find(is("held"))); for (let i = 0; i < 6; i++) shell("input keyevent 67"); const freed = await until((l) => l.includes(offered), 60); shot("u-form-freed"); check("emptying the form lets it restart", freed.line.includes(offered) && restarts() === 1, `${restarts()} ; ${freed.line}`); noCrash("u-form");
  // A sign-in request on the screen holds it.
  stop(); shell(`pm uninstall ${PACKAGE}`); await net(false); install("old-b.apk"); adb("logcat", "-c"); shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`); await waitFor(is("Sign in"), 90); await dismiss();
  const requestPid = pid(); await net(true); await home(); front(); const asked = await until((l) => l.includes("a new version is ready"), 90); shot("u-request-held"); check("a sign-in request: it downloads, says it is waiting, and doesn't restart", asked.line.includes("a new version is ready"), asked.seen.join(" → "));
  for (let i = 0; i < 3; i++) { await home(); front(); await pause(12); } const there = await screen("u-request-held"); check("a sign-in request: still there, whole, after three returns and 36 more seconds, no restart", ["Layout MacBook Pro", "⚠ Not trusted", "203.0.113.7", "Sign in"].every((t) => there.some(is(t))) && restarts() === 0 && pid() === requestPid, String(restarts())); await clear("u-request-held"); noCrash("u-request");
} else if (mode === "keyboard") {
  shell("settings put secure show_ime_with_hard_keyboard 1"); shell("cmd connectivity airplane-mode enable"); shell("svc wifi disable"); shell("svc data disable"); await pause(4);
  const dismiss = async () => { const wait = (await screen()).find(is("Wait")); if (wait !== undefined) { note("a System UI dialog was in the way"); await tap(wait); } };
  // Where the keyboard starts: the highest key-row node it draws.
  const imeTop = () => { const d = shell("dumpsys window windows"); const block = d.split(/(?=Window #\d+ )/).find((b) => /Window #\d+ Window\{[^}]*InputMethod\}/.test(b)) ?? ""; const shown = /isOnScreen=true|mHasSurface=true/.test(block) && /isVisible=true/.test(block); const g = /mGivenContentInsets=\[\d+,(\d+)\]/.exec(block), f = / frame=\[(-?\d+),(-?\d+)\]/.exec(block) ?? /frame=\[(-?\d+),(-?\d+)\]/.exec(block); const top = f === null ? undefined : Number(f[2]) + Number(g?.[1] ?? 0); return { shown, top, raw: block.split("\n").filter((l) => /Insets|frame=|isVisible|isOnScreen/.test(l)).map((l) => l.trim()).join(" ; ").slice(0, 300) }; };
  install("copy-b.apk");
  for (const size of ["1080x2400", "1080x1920", "1080x1600"]) {
    shell(`wm size ${size}`); await pause(5); stop(); launch(); await dismiss(); await waitFor(is("Sign out"), 90); await dismiss();
    await tap((await screen()).find(is("Organizations"))); await tap(await waitFor(is("+ New"), 40)); await waitFor(is("New organization"), 30); await tap((await screen()).find(has("Self-hosted"))); await pause(2);
    const key = (await screen()).find((n) => n.words.some((w) => w.startsWith("Admin key"))); await tap(key); await pause(3); shell("input text k"); await pause(2);
    const ime = imeTop(); const now = await screen(`kb-${size}`); shot(`kb-${size}`); const focused = /<node [^>]*class="android.widget.EditText"[^>]*focused="true"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(shell("uiautomator dump /sdcard/k.xml > /dev/null; cat /sdcard/k.xml"));
    note(`${size}: keyboard ${JSON.stringify(ime)}; focused field ${focused?.[2]}..${focused?.[4]}; Create ${JSON.stringify(now.find(is("Create"))?.y2)}`);
    check(`${size}: the keyboard is open`, ime.shown && ime.top !== undefined, ime.raw);
    check(`${size}: Admin key, being typed into, is above it`, focused !== null && ime.top !== undefined && +focused[4]! <= ime.top);
    let create: Node | undefined; for (let i = 0; i < 4; i++) { shell(`input swipe 540 ${Math.round(Number(size.split("x")[1]) * 0.42)} 540 ${Math.round(Number(size.split("x")[1]) * 0.22)} 400`); await pause(2); create = (await screen()).find(is("Create")); if (create !== undefined && ime.top !== undefined && create.y2 <= ime.top) break; } shot(`kb-${size}-swiped`);
    check(`${size}: Create can be scrolled above the keyboard`, create !== undefined && ime.top !== undefined && create.y2 <= ime.top, JSON.stringify(create));
    shell("input keyevent 111"); await pause(2); await clear(`kb-${size}-closed`); shot(`kb-${size}-closed`);
    stop(); shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`); await dismiss(); await waitFor(is("Sign in"), 60);
    let box: Node | undefined; for (let i = 0; i < 4 && box === undefined; i++) { box = (await screen()).find(is("Trust this machine")); if (box === undefined) await swipe(); } await tap(box);
    let nick: Node | undefined; for (let i = 0; i < 4 && nick === undefined; i++) { nick = (await screen()).find((n) => n.words.includes("Layout MacBook Pro") && n.y2 - n.y1 > 70); if (nick === undefined) await swipe(); } await tap(nick); await pause(3); shell("input text z"); await pause(2);
    const ime2 = imeTop(); const f2 = /<node [^>]*class="android.widget.EditText"[^>]*focused="true"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(shell("uiautomator dump /sdcard/k.xml > /dev/null; cat /sdcard/k.xml")); shot(`kb-${size}-approval`);
    check(`${size}: the approval page's Nickname, being typed into, is above the keyboard`, f2 !== null && ime2.top !== undefined && +f2[4]! <= ime2.top, `field ${f2?.[2]}..${f2?.[4]} keyboard ${ime2.top} shown ${ime2.shown}`);
    let sign: Node | undefined; for (let i = 0; i < 4; i++) { sign = (await screen()).find(is("Sign in")); if (sign !== undefined && ime2.top !== undefined && sign.y2 <= ime2.top) break; shell(`input swipe 540 ${Math.round(Number(size.split("x")[1]) * 0.42)} 540 ${Math.round(Number(size.split("x")[1]) * 0.22)} 400`); await pause(2); }
    check(`${size}: the approval page's Sign in can be reached with the keyboard open`, sign !== undefined && ime2.top !== undefined && sign.y2 <= ime2.top, JSON.stringify(sign)); shot(`kb-${size}-approval-signin`);
    shell("input keyevent 111"); await pause(1); noCrash(`kb-${size}`);
  }
} else if (mode === "after") {
  const colour = () => { const raw = Buffer.from(adb("exec-out", "screencap").bytes); const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), s = raw.length - w * h * 4; const n = new Map<string, number>(); for (let p = s; p + 3 < raw.length; p += 388) { const c = `${raw[p]},${raw[p + 1]},${raw[p + 2]}`; n.set(c, (n.get(c) ?? 0) + 1); } return [...n].sort((x, y) => y[1] - x[1])[0]![0]; };
  shell("cmd connectivity airplane-mode enable"); shell("svc wifi disable"); shell("svc data disable"); shell("cmd uimode night no"); shell("settings put secure show_ime_with_hard_keyboard 1"); await pause(4); adb("logcat", "-c");
  install("copy-10.apk"); launch(); await waitFor(has("Appearance"), 90);
  const was = await versionLine(); note(was); check("after: the old copy runs 0.10.0", was.includes("Jive 0.10.0"), was);
  check("after: Dark chosen on 0.10.0", await tap(await find(is("Dark"))) && colour() === "18,18,18", colour()); shot("after-010-dark");
  install("copy-a.apk"); launch(); await waitFor(is("Create an account"), 90); await pause(3);
  check("after: 0.14.1 over 0.10.0 keeps the saved Dark (secure-store survives)", colour() === "18,18,18", colour()); await clear("after-dark"); shot("after-0141-dark"); noCrash("after-upgrade");
  for (const t of [{ label: "Light", c: "255,255,255" }, { label: "Dark", c: "18,18,18" }, { label: "Light", c: "255,255,255" }]) { check(`after: ${t.label} applies`, await tap(await find((n) => n.words.some((w) => w === t.label || w === "✓ " + t.label))) && colour() === t.c, colour()); }
  stop(); launch(); await waitFor(is("Create an account"), 60); await pause(2); check("after: Light survives a relaunch", colour() === "255,255,255", colour());
  shell("settings put system accelerometer_rotation 0"); shell("settings put system user_rotation 1"); await pause(4); const land = (await screen()).some(is("Accounts")); check("after: turned on its side, it still draws", land); await clear("after-landscape"); shot("after-landscape"); note("the app's own orientation is portrait: " + shell("wm size") + " " + shell("dumpsys window displays | grep -m1 cur=")); shell("settings put system user_rotation 0"); await pause(3); noCrash("after-appearance");
  install("copy-b.apk"); stop(); launch(); await waitFor(is("Sign out"), 90);
  let seen = ""; for (let i = 0; i < 8 && !seen.includes("Phone approval"); i++) { await swipe(); seen = (await screen()).flatMap((n) => n.words).join(" "); } check("after: the signed-in page scrolls down to Phone approval", seen.includes("Phone approval")); await clear("after-scrolled"); shot("after-scrolled");
  for (let i = 0; i < 6; i++) { shell("input swipe 540 700 540 1700 250"); await pause(1); } check("after: and back up to the tabs", (await screen()).some(is("Accounts")));
  await tap((await screen()).find(is("Organizations"))); await tap(await waitFor(is("+ New"), 40)); check("after: + New opens the form", (await waitFor(is("New organization"), 30)) !== undefined);
  await tap((await screen()).find(has("Self-hosted"))); await waitFor(has("Server address"), 20); shot("after-form");
  const ime = () => { const d = shell("dumpsys window"); const m = /type=ime frame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\] visible=true/.exec(d); return m === null ? undefined : +m[2]!; };
  for (const f of [{ hint: "Name", value: "typed-name" }, { hint: "Server address", value: "http://127.0.0.1:3298" }, { hint: "Admin key", value: "t-admin-key" }]) {
    const field = await waitFor((n) => n.words.some((w) => w === f.hint || w.startsWith(f.hint)) && n.y2 - n.y1 > 60, 15) ?? (await screen()).find(has(f.hint === "Server address" ? "convex.example" : f.hint)); await tap(field); shell(`input text '${f.value}'`); await pause(3);
    const top = ime(); const xml = shell("uiautomator dump /sdcard/k.xml; cat /sdcard/k.xml"); const m = /<node [^>]*class="android.widget.EditText"[^>]*focused="true"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(xml); shot(`after-typing-${f.hint.replace(" ", "-")}`);
    check(`after: typing into ${f.hint}: the keyboard is open and the field is above it`, top !== undefined && m !== null && +m[4]! <= top, `field bottom ${m?.[4]} keyboard top ${top}`);
    if (f.hint !== "Admin key") check(`after: ${f.hint} holds what was typed`, xml.includes(f.value)); else check("after: the admin key isn't shown", !xml.includes(f.value));
  }
  noCrash("after-keyboard");
} else if (mode === "candidate") {
  await cutNetwork();
  adb("logcat", "-c");
  install("copy-a.apk"); launch();
  const line = await tabsCheck("a");
  check("a: it runs the candidate's JavaScript on runtime 0.5.0", line.includes("Jive " + process.env["CANDIDATE"]) && line.includes("runtime 0.5.0"), line);
  stop(); launch(); let offline = ""; for (let i = 0; i < 15 && !offline.includes("couldn't"); i++) { await pause(3); offline = (await screen()).flatMap((n) => n.words).find((w) => w.includes("· runtime ")) ?? ""; } note(`a offline: ${offline}`);
  check("a: offline, the line says no connection and nothing raw", /· couldn't check for a new version: no connection$/.test(offline), offline); shot("a-offline");
  noCrash("a"); stop(); launch(); await waitFor(is("Create an account"), 60); noCrash("a-relaunched");
  install("copy-b.apk"); stop(); launch();
  check("b: the signed-in account page draws", (await waitFor(is("Sign out"), 90)) !== undefined); await clear("b-account"); shot("b-account"); await swipe(); await clear("b-account-scrolled"); shot("b-account-scrolled"); for (let i = 0; i < 3; i++) { shell("input swipe 540 700 540 1700 300"); await pause(1); }
  await tap((await screen()).find(is("Organizations")));
  const plus = await waitFor(is("+ New"), 40); await clear("b-dropdown"); const listed = await screen(); shot("b-dropdown");
  const entries = ["open-empires", "jive-sh"].map((n) => listed.find(is(n)));
  check("b: the organization dropdown is open, vertical, + New last", plus !== undefined && entries.every((e) => e !== undefined && e.y2 <= plus.y1 + 2), JSON.stringify({ plus, entries }));
  check("b: an organization opens from it", await tap(listed.find(is("jive-sh"))) && (await waitFor(has("fiery-rat-314"), 30)) !== undefined); shot("b-organization");
  const trigger = (await screen()).find((n) => n.words.includes("Organization") || n.words.some((w) => w.startsWith("jive-sh ")));
  check("b: the dropdown opens again", await tap(trigger) && (await waitFor(is("+ New"), 30)) !== undefined); shot("b-dropdown-again");
  noCrash("b"); stop();
  shell(`am start -W -n ${PACKAGE}/.MainActivity -a android.intent.action.VIEW -d https://jive.sh/login?request=test-request`);
  check("b: the approval page draws with Sign in visible", (await waitFor(is("Sign in"), 60)) !== undefined);
  await clear("b-approval"); const approval = await screen(); shot("b-approval");
  for (const text of ["Layout MacBook Pro", "⚠ Not trusted", "Toronto, Ontario, CA", "203.0.113.7"]) check(`b: the approval page shows ${text}`, approval.some(is(text)));
  noCrash("b-approval");
  // Sign out, with no network: the push token can't be read, and that must not keep the person signed in.
  stop(); launch(); const out = await waitFor(is("Sign out"), 60); adb("logcat", "-c"); await tap(out);
  let calls: ReadonlyArray<string> = []; for (let i = 0; i < 10 && !calls.includes("sessions:signOut"); i++) { await pause(3); calls = [...adb("logcat", "-d", "-v", "brief").text.matchAll(/prelude call (\S+?)['"]?\s/g)].map((m) => m[1]!); }
  check("b: Sign out ends the session though the push token can't be read", calls.includes("sessions:signOut"), calls.join(" ")); noCrash("b-sign-out");
  for (const copy of [{ apk: "copy-z.apk", fixed: true }, { apk: "copy-y.apk", fixed: false }]) {
    install(copy.apk); stop(); launch(); const t = await tabsTop(); shot(copy.fixed ? "z-no-insets" : "y-no-insets-control");
    check(copy.fixed ? "z: with no insets from the window, nothing is under the status bar" : "y: the control, the same without the fix, is drawn under the status bar", t.found && (copy.fixed ? t.top >= t.bar : t.top >= 0 && t.top < t.bar), JSON.stringify(t));
  }
  noCrash("insets");
  // The rate on real cold starts, with the candidate as it is.
  install("copy-a.apk"); const tops: Array<number> = []; for (let i = 0; i < 12; i++) { stop(); await pause(2); launch(); tops.push((await tabsTop()).top); }
  check("a: 12 cold starts, nothing under the status bar", tops.every((y) => y > 63), tops.join(" "));
} else {
  adb("logcat", "-c");
  const offered = process.env["OFFERED_UPDATE"]!;
  install("old.apk");
  let line = "";
  for (let i = 1; i <= 6; i++) { stop(); launch(); await waitFor(has("Appearance"), 90); await pause(20); line = await versionLine(); note(`launch ${i}: ${line}`); if (line.includes(offered)) break; }
  check("live: the untouched 0.5.0 APK took the update production offers, by itself", line.includes(offered) && line.includes("runtime 0.5.0"), `${line} ; offered ${offered}`);
  stop(); launch(); check("live: the signed-out page draws", (await waitFor(is("Create an account"), 90)) !== undefined); shot("live-signed-out"); await clear("live-signed-out"); noCrash("live");
  stop(); launch(); await waitFor(has("Appearance"), 60); const again = await versionLine();
  check("live: it still runs that update on the next launch (no fallback)", again.includes(offered), again); noCrash("live-again");
}
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
