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
}
function noCrash(where: string) {
  const log = adb("logcat", "-d", "-v", "threadtime").text; writeFileSync(`out/${where}.logcat.txt`, log); adb("logcat", "-c");
  const evidence = crashEvidence(log, PACKAGE);
  writeFileSync(`out/${where}.crashes.json`, JSON.stringify(evidence, null, 2));
  const bad = evidence.filter((event) => event.fails).map((event) => event.line);
  const pid = shell(`pidof ${PACKAGE}`);
  check(`${where}: running, no crash and no JavaScript error in logcat`, pid !== "" && bad.length === 0, bad.slice(0, 5).join(" || ") || `pid ${pid}`);
}
const install = (apk: string) => { const r = adb("install", "-r", apk); check(`${apk} installs`, (r.text + r.err).includes("Success"), (r.text + r.err).trim()); };

note(`Android ${shell("getprop ro.build.version.release")} API ${shell("getprop ro.build.version.sdk")} ${shell("wm size")}`);
/** Whether a real HTTP request from the device is answered. */

check("the production channel advertised an update for runtime 0.5.0", process.env.OFFERED_UPDATE === "01a2386a-4517-7437-b57d-de3669442e2d");
install("old.apk");
const expected = "0.27.0 · Up to date";
adb("logcat", "-c");
let line = "";
for (let launchNumber = 0; launchNumber < 3; launchNumber++) {
  if (launchNumber > 0) stop();
  launch();
  await waitFor(is("Sign in"), 60);
  await pause(15);
  const words = (await screen("production-ota")).flatMap((node) => node.words);
  line = words.find((word) => /^(?:Jive )?\d+\.\d+\.\d+/.test(word)) ?? "";
  note("launch " + (launchNumber + 1) + ": " + line);
  if (line === expected) break;
}
shot("production-ota");
check("the original APK shows the new release and update status", line === expected, line);
const signedOut = (await screen("production-ota")).flatMap((node) => node.words);
check("the original APK signs in without preference controls", signedOut.includes("Sign in") && !signedOut.includes("Appearance") && !signedOut.includes("Account"));
noCrash("production-ota");
process.exit(failures === 0 ? 0 : 1);
