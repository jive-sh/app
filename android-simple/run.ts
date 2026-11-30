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
      const a = (k: string) => decode(new RegExp(`(?:^| )${k}="([^"]*)"`).exec(m[1]!)?.[1] ?? "");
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
async function waitFor(m: (n: Node) => boolean, seconds: number) { const end = Date.now() + seconds * 1000; for (;;) { const n = (await screen()).find(m); if (n !== undefined || Date.now() > end) return n; await pause(2); } }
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
if (mode === "candidate") {
  shell("cmd connectivity airplane-mode enable"); shell("svc wifi disable"); shell("svc data disable"); await pause(4);
  const ping = shell("ping -c 1 -W 2 8.8.8.8");
  check("the emulator's network is off", !/ 0% packet loss|1 received/.test(ping), ping);
  if (failures > 0) process.exit(1);
  adb("logcat", "-c");
  install("copy-a.apk"); launch();
  const line = await tabsCheck("a");
  check("a: it runs the candidate's JavaScript on runtime 0.5.0", line.includes("Jive 0.14.1") && line.includes("runtime 0.5.0"), line);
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
} else {
  adb("logcat", "-c");
  const offered = process.env["OFFERED_UPDATE"]!;
  install("old.apk");
  let line = "";
  for (let i = 1; i <= 6; i++) { stop(); launch(); await waitFor(has("Appearance"), 90); await pause(20); line = await versionLine(); note(`launch ${i}: ${line}`); if (line.includes(offered)) break; }
  check("live: the untouched 0.5.0 APK took the update production offers, by itself", line.includes(offered) && line.includes("runtime 0.5.0"), `${line} ; offered ${offered}`);
  stop(); launch(); await tabsCheck("live"); noCrash("live");
  stop(); launch(); await waitFor(has("Appearance"), 60); const again = await versionLine();
  check("live: it still runs that update on the next launch (no fallback)", again.includes(offered), again); noCrash("live-again");
}
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
