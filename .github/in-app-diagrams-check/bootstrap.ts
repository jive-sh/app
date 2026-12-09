/// <reference types="bun" />
// The phone's path from the 0.5.0 production APK to the newest build: install old.apk, let it take its last
// over-the-air update, then tap through whatever Android and Chrome show until the new build runs. Every tap is
// recorded with the screen it was made on, so the count is what a person would make.
import { mkdirSync, writeFileSync } from "node:fs";

const PACKAGE = "sh.jive.app";
mkdirSync("out", { recursive: true });
const adb = (...args: ReadonlyArray<string>) => {
  const r = Bun.spawnSync(["timeout", "90", "adb", ...args], { stdout: "pipe", stderr: "pipe" });
  return { bytes: r.stdout, text: r.stdout.toString() + r.stderr.toString() };
};
const shell = (command: string) => adb("shell", command).text.trim();
const pause = (seconds: number) => Bun.sleep(seconds * 1000);
const note = (text: string) => console.log(`NOTE  ${text}`);

interface Node { readonly words: ReadonlyArray<string>; readonly x: number; readonly y: number; readonly pkg: string }
async function screen(): Promise<ReadonlyArray<Node>> {
  for (let attempt = 0; attempt < 4; attempt++) {
    shell("uiautomator dump /sdcard/u.xml");
    const xml = adb("exec-out", "cat", "/sdcard/u.xml").text;
    const nodes = [...xml.matchAll(/<node ([^>]*?)\/?>/g)].flatMap((match) => {
      const attribute = (key: string) => new RegExp(`(?:^| )${key}="([^"]*)"`).exec(match[1]!)?.[1] ?? "";
      const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attribute("bounds"));
      if (bounds === null) return [];
      return [{ words: [attribute("text"), attribute("content-desc")].filter((word) => word !== ""), x: (+bounds[1]! + +bounds[3]!) / 2, y: (+bounds[2]! + +bounds[4]!) / 2, pkg: attribute("package") }];
    });
    if (nodes.length > 0) return nodes;
    await pause(3);
  }
  return [];
}
let shots = 0;
const shot = (name: string) => writeFileSync(`out/${String(++shots).padStart(2, "0")}-${name}.png`, adb("exec-out", "screencap", "-p").bytes);
const versionLine = (nodes: ReadonlyArray<Node>) => nodes.filter((node) => node.pkg === PACKAGE).flatMap((node) => node.words).find((word) => /^\d+\.\d+\.\d+/.test(word)) ?? "";
const launch = () => shell(`am start -W -n ${PACKAGE}/.MainActivity`);
const installedVersion = () => /^\s*versionName=(\S+)/m.exec(shell(`dumpsys package ${PACKAGE}`))?.[1];
const targetVersion = "0.7.0";
const updatedOnProduction = (line: string) => line.startsWith("0.60.1") && line.includes("Up to date");

// 1. The 0.5.0 APK, as on his phone, takes its newest update for runtime 0.5.0 by itself.
note(adb("install", "-r", "old.apk").text.trim());
if (installedVersion() !== "0.5.0") throw new Error("The production runtime 0.5.0 APK did not install");
let line = "";
for (let launchNumber = 0; launchNumber < 4 && !line.startsWith("0.59.0"); launchNumber++) {
  if (launchNumber > 0) shell(`am force-stop ${PACKAGE}`);
  launch();
  await pause(25);
  line = versionLine(await screen());
  note(`launch ${launchNumber + 1}: ${line}`);
}
shot("old-apk-on-0.59.0");
const oldOtaApplied = line.startsWith("0.59.0");
console.log(`${oldOtaApplied ? "PASS" : "FAIL"}  the 0.5.0 APK runs 0.59.0 (${line})`);

// 2. From here every tap a person would make is counted, until the new build runs.
const BUTTONS = ["Download anyway", "Download", "Keep", "Open", "Settings", "Install", "Update", "Continue", "OK", "Allow"];
const taps: Array<string> = [];
for (let round = 0; round < 40; round++) {
  await pause(4);
  if (installedVersion() === targetVersion) break;
  const nodes = await screen();
  // Android's "allow from this source" switch, then back to the installer.
  const toggle = nodes.find((node) => node.words.some((word) => word.startsWith("Allow from this source")));
  if (toggle !== undefined) {
    shot(`tap-${taps.length + 1}-allow-from-this-source`);
    taps.push("Allow from this source"); shell(`input tap ${toggle.x} ${toggle.y}`);
    await pause(2); shell("input keyevent KEYCODE_BACK"); taps.push("Back");
    continue;
  }
  const button = BUTTONS.flatMap((word) => nodes.filter((node) => node.pkg !== PACKAGE && node.words.includes(word))).at(0);
  if (button === undefined) { if (round % 5 === 0) shot(`waiting-${round}`); continue; }
  shot(`tap-${taps.length + 1}-${button.words[0]!.replaceAll(" ", "-")}`);
  taps.push(`${button.words[0]} (${button.pkg})`);
  shell(`input tap ${button.x} ${button.y}`);
}
console.log(`TAPS  ${taps.length}: ${taps.join(" → ")}`);

// 3. The new build runs and takes its own updates from the production channel.
shell(`am force-stop ${PACKAGE}`);
for (let launchNumber = 0; launchNumber < 3; launchNumber++) {
  if (launchNumber > 0) shell(`am force-stop ${PACKAGE}`);
  launch();
  await pause(25);
  line = versionLine(await screen());
  note(`new build launch ${launchNumber + 1}: ${line}`);
  if (updatedOnProduction(line)) break;
}
shot("new-build");
const version = installedVersion();
const updateCheckPassed = updatedOnProduction(line);
console.log(`${version === targetVersion ? "PASS" : "FAIL"}  installed APK version is ${version ?? "unknown"} (expected ${targetVersion})`);
console.log(`${updateCheckPassed ? "PASS" : "FAIL"}  0.60.1 is up to date on the production channel (${line})`);
writeFileSync("out/taps.json", JSON.stringify({ taps, version, oldOtaApplied, versionLine: line, updateCheckPassed }, null, 2));
if (!oldOtaApplied || version !== targetVersion || !updateCheckPassed) process.exitCode = 1;
