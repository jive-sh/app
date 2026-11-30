/// <reference types="bun" />
// The untouched 0.5.0 APK really downloads and runs 0.10.0 (EAS serves it by its id), then is offered what production
// offers. Counts how many times it must be opened until it runs something newer, by how it is left in between.
import { readFileSync } from "node:fs";
import { mkdirSync, writeFileSync } from "node:fs";
// Usage: bun run.ts candidate  (two copies of the 0.5.0 APK holding the candidate's JavaScript, network off)
//        bun run.ts live       (the untouched 0.5.0 APK, network on, taking the update production offers)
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


const OLD = "01a2287e-d26c-7784-8f7b-f391a6837363", PROJECT = "e882dece-57c7-4915-aade-baafb77f0a0c";
let offer: "0.10.0" | "newest" = "0.10.0"; let served = 0;
Bun.serve({ port: 443, hostname: "127.0.0.1", tls: { cert: readFileSync("android-hop/tls/server.pem"), key: readFileSync("android-hop/tls/server.key") }, async fetch(request) {
  const host = (request.headers.get("host") ?? "").split(":")[0];
  if (host !== "u.expo.dev") return new Response("nothing here", { status: 404 });
  served++; const headers = new Headers(); for (const [k, v] of request.headers) if (/^(expo-|accept$)/i.test(k)) headers.set(k, v);
  const real = await fetch(offer === "0.10.0" ? `https://u.expo.dev/update/${OLD}` : `https://u.expo.dev/${PROJECT}`, { headers });
  const out = new Headers(); for (const [k, v] of real.headers) if (/^(content-type|expo-)/i.test(k)) out.set(k, v);
  return new Response(await real.arrayBuffer(), { status: real.status, headers: out });
} });
for (const host of ["u.expo.dev", "api.jive.sh", "exp.host"]) { let p = ""; for (let i = 0; i < 60; i++) { p = shell(`ping -c 1 -W 1 ${host}`); if (/^PING/.test(p)) break; await pause(3); } if (!p.includes("(10.0.2.2)")) { check("the production hosts resolve to this machine", false, p); process.exit(1); } }
note(`Android ${shell("getprop ro.build.version.release")} API ${shell("getprop ro.build.version.sdk")}`);
const pid = () => shell(`pidof ${PACKAGE}`);
const tapIcon = () => shell(`am start -n ${PACKAGE}/.MainActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`);
const dismiss = async () => { const w = (await screen()).find(is("Wait")); if (w !== undefined) { note("a System UI dialog was in the way"); await tap(w); } };
const line = async () => { for (let i = 0; i < 5; i++) { const l = (await screen()).flatMap((n) => n.words).find((w) => w.includes("· runtime ")); if (l !== undefined) return l; await dismiss(); await swipe(); } return ""; };
const short = (l: string) => l.replace(/ · runtime.*?(update [0-9a-f]{8}|built-in).*/, " $1");
const inRecents = () => shell("dumpsys activity recents | grep -c 'Recent #.*sh.jive.app'").trim() !== "0";
const leaveBy: Record<string, () => Promise<void>> = {
  "swiped from recents": async () => { shell("input keyevent KEYCODE_APP_SWITCH"); await pause(4); shot("recents"); for (let i = 0; i < 4 && inRecents(); i++) { shell("input swipe 540 1300 540 50 120"); await pause(3); } shot("recents-after"); note(`the card after the swipe: ${inRecents() ? "STILL in recents" : "gone from recents"}`); },
  "Back": async () => { shell("input keyevent KEYCODE_BACK"); await pause(4); },
  "Home": async () => { shell("input keyevent KEYCODE_HOME"); await pause(4); },
  "Home, then 60 seconds": async () => { shell("input keyevent KEYCODE_HOME"); await pause(60); },
  "force-stopped (the control)": async () => { stop(); await pause(2); },
};
check("the untouched 0.5.0 APK installs", adb("install", "-r", "old.apk").text.includes("Success"));
for (const [how, leave] of Object.entries(leaveBy)) {
  stop(); shell(`pm clear ${PACKAGE}`); offer = "0.10.0"; let at = "";
  for (let i = 0; i < 6 && !at.includes(OLD); i++) { stop(); tapIcon(); await waitFor(has("Appearance"), 90); await dismiss(); await pause(15); at = await line(); }
  if (!at.includes(OLD)) { check(`${how}: really running 0.10.0 as a downloaded update`, false, at); continue; }
  stop(); await pause(1); offer = "newest"; const seen: Array<string> = []; let opened = 0, newest = false;
  while (opened < 6 && !newest) {
    const was = pid(); tapIcon(); opened++; await waitFor(has("· runtime "), 60); await dismiss(); await pause(15); const now = await line();
    seen.push(`open ${opened}: ${short(now)} (${was === "" ? "new process" : was === pid() ? "same process" : "new process"})`);
    newest = now !== "" && !now.includes(OLD); if (newest) { shot(`hop-${how.replace(/[^a-z]+/gi, "-")}`); break; }
    const before = pid(); await leave(); seen.push(`  left by ${how}: the process is ${pid() === before ? "still running" : pid() === "" ? "gone" : "another"}`);
  }
  note(`${how}: ${newest ? `newest on open ${opened}` : `still 0.10.0 after ${opened} opens`}\n      ${seen.join("\n      ")}`);
}
noCrash("hop"); note(`the update server was asked ${served} times`);
process.exit(failures === 0 ? 0 : 1);
