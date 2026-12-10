import { startFixture } from "./fixture";

const evidence = ".e2e/android-workflows/evidence/";
const app = "sh.jive.app";
const fixture = startFixture();

async function adb(...args: string[]) {
  const command = Bun.spawn(["timeout", "60", "adb", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(command.stdout).bytes(), new Response(command.stderr).text(), command.exited,
  ]);
  if (code !== 0) throw new Error("adb " + args.join(" ") + " exited " + code + ": " + stderr);
  return stdout;
}

const text = async (...args: string[]) => new TextDecoder().decode(await adb(...args));
const shell = (...args: string[]) => text("shell", ...args);
const capture = async (name: string) => {
  await Bun.write(evidence + name + ".png", await adb("exec-out", "screencap", "-p"));
  return await tree(name);
};

async function tree(name?: string) {
  await shell("uiautomator", "dump", "/sdcard/workflow-fixture.xml").catch(() => undefined);
  const xml = await text("exec-out", "cat", "/sdcard/workflow-fixture.xml").catch(() => "");
  if (name) await Bun.write(evidence + name + ".xml", xml);
  return xml;
}

function centerOf(xml: string, label: string) {
  for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
    const labels = [...node.matchAll(/(?:text|content-desc)="([^"]*)"/g)].map(([, value]) => value);
    if (!labels.some((value) => value === label || value?.startsWith(label + ", "))) continue;
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (!bounds) continue;
    const [, x1, y1, x2, y2] = bounds.map(Number);
    if (x2! > x1! && y2! > y1!) return [Math.round((x1! + x2!) / 2), Math.round((y1! + y2!) / 2)];
  }
}

async function tap(label: string) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const center = centerOf(await tree(), label);
    if (center) {
      await shell("input", "tap", ...center.map(String));
      return;
    }
    await Bun.sleep(400);
  }
  throw new Error("The Android screen never showed " + label);
}

const activity = app + "/.MainActivity";
const launch = () => shell("am", "start", "-W", "-n", activity);

async function awaitOta() {
  const deadline = Date.now() + 90000;
  while (!fixture.isRunningUpdate() && Date.now() < deadline) await Bun.sleep(300);
  if (!fixture.isRunningUpdate()) throw new Error("The emulator never checked in on fixture OTA " + fixture.updateId);
}

function evaluate(socketAddress: string, expression: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketAddress);
    const timer = setTimeout(() => { socket.close(); reject(new Error("WebView DevTools did not answer")); }, 5000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      resolve(message.result?.result?.value);
    };
    socket.onerror = () => { clearTimeout(timer); reject(new Error("Could not connect to WebView DevTools")); };
  });
}

interface DrawnDiagram {
  url: string;
  ready: string;
  width: number;
  height: number;
  bodyHeight: number;
  shapes: number;
  canvas: { width: number; height: number; top: number; bottom: number } | undefined;
  text: string;
}
async function inspectDiagram(): Promise<DrawnDiagram | undefined> {
  const pid = (await shell("pidof", app)).trim().split(/\s+/)[0];
  if (!pid) return;
  const endpoint = "webview_devtools_remote_" + pid;
  await adb("forward", "tcp:9222", "localabstract:" + endpoint);
  const pages = await fetch("http://127.0.0.1:9222/json", { signal: AbortSignal.timeout(3000) }).then((r) => r.json()) as Array<{ url: string; webSocketDebuggerUrl: string }>;
  const page = pages.find(({ url }) => url.startsWith("file:")) ?? pages[0];
  if (!page) return;
  return await evaluate(page.webSocketDebuggerUrl, [
    "({ url: location.href, ready: document.readyState, width: innerWidth, height: innerHeight, bodyHeight: document.body?.clientHeight,",
    "shapes: document.querySelectorAll('.djs-shape').length,",
    "canvas: document.querySelector('.jive-canvas')?.getBoundingClientRect().toJSON(),",
    "text: document.body?.innerText.slice(0, 1500) })",
  ].join(" ")) as DrawnDiagram | undefined;
}

async function waitForDiagram() {
  const deadline = Date.now() + 35000;
  let latest: DrawnDiagram | undefined;
  while (Date.now() < deadline) {
    try {
      latest = await inspectDiagram() ?? latest;
      if (latest?.shapes && latest.canvas && latest.canvas.width > 0 && latest.canvas.height >= 120 &&
        latest.canvas.top >= 0 && latest.canvas.top < latest.height && latest.text.includes("Decide")) break;
    } catch (error) {
      console.log(String(error));
    }
    await Bun.sleep(500);
  }
  return latest;
}

try {
  await shell("wm", "size", "824x1830");
  await shell("wm", "density", "320");
  console.log(await shell("wm", "size"), await shell("wm", "density"), "(412 × 915 dp)");
  await adb("reverse", "tcp:8765", "tcp:8765");
  await adb("install", "-r", "android/app/build/outputs/apk/release/app-release.apk");
  await adb("logcat", "-c");
  await launch();
  console.log("Android app PID", (await shell("pidof", app)).trim());
  await awaitOta();
  await tap("Organizations");
  await tap("Workflows");
  await tap("Open commentAnswering");
  const diagram = await waitForDiagram();
  const graphReads = fixture.graphReads();
  await Bun.write(evidence + "diagram.json", JSON.stringify({ updateId: fixture.updateId, graphReads, diagram }, null, 2));
  console.log("Native workflow diagram", JSON.stringify({ graphReads, diagram }));
  const xml = await capture("comment-answering");
  const topHasFigure = centerOf(xml, "Fit the whole diagram") !== undefined || centerOf(xml, "Fit") !== undefined;
  if (!diagram?.shapes || !diagram.canvas || diagram.canvas.height < 120 || diagram.canvas.width <= 0 || !topHasFigure) {
    for (let step = 0; step < 5; step++) await shell("input", "swipe", "410", "1500", "410", "650", "350");
    await capture("comment-answering-figures");
    throw new Error("The registered commentAnswering diagram is absent from the top of the 412 × 915 Android screen");
  }
} catch (error) {
  await capture("failure").catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await Bun.write(evidence + "logcat.txt", await text("logcat", "-d", "-v", "threadtime"));
  fixture.server.stop(true);
}
