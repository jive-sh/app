import { describe, expect, test } from "bun:test";
import { createHolds, holds as appHolds, withoutRestart } from "./holds";
import { createUpdater, finishedCheckOf, saysNoConnection, updateStatusText, type NotOffered, type UpdateStatus, type UpdateSource } from "./updater";

/** A phone whose server offers `offered`, and what a restart does to it. Restarting makes a new updater, as a real one does. */
function phone(start: { readonly offered: string | undefined; readonly refused?: NotOffered; readonly restarted?: ReadonlyArray<string> }) {
  const world = {
    offered: start.offered, refused: start.refused ?? "nothingNewer", running: "old", restarted: [...(start.restarted ?? [])] as ReadonlyArray<string>, downloads: 0, reloads: [] as Array<string>, statuses: [] as Array<UpdateStatus>,
    checkFails: undefined as string | undefined, fetchFails: undefined as string | undefined, saveFails: false, reloadFails: false, downloads_ok: true, holds: createHolds(), duringSave: () => undefined as void,
  };
  const source = (): UpdateSource => ({
    runningUpdateId: world.running,
    async check() { if (world.checkFails !== undefined) throw new Error(world.checkFails); return world.offered === undefined ? { available: false, why: world.refused } : { available: true, updateId: world.offered }; },
    async fetch() { if (world.fetchFails !== undefined) throw new Error(world.fetchFails); world.downloads++; return { downloaded: world.downloads_ok }; },
    async reload() { world.reloads.push(world.offered!); if (world.reloadFails) throw new Error("Could not reload application"); },
    readRestarted: async () => world.restarted,
    async saveRestarted(ids) { if (world.saveFails) throw new Error("the keystore is locked"); world.duringSave(); world.restarted = ids; },
  });
  const boot = () => createUpdater({ source: source(), holds: world.holds, onStatus: (status) => { world.statuses.push(status); } });
  return { world, boot, kinds: () => world.statuses.map(({ kind }) => kind) };
}
const settle = () => new Promise((done) => setTimeout(done, 5));

describe("the app updates itself", () => {
  test("it checks, downloads and restarts into a newer version in the same launch", async () => {
    const { world, boot, kinds } = phone({ offered: "new" });
    await boot().run();
    expect(kinds()).toEqual(["checking", "downloading", "restarting"]);
    expect(world.reloads).toEqual(["new"]);
  });

  test("with nothing newer it is up to date and never restarts", async () => {
    const { world, boot, kinds } = phone({ offered: undefined });
    await boot().run();
    world.offered = "old";
    await boot().run();
    expect(kinds()).toEqual(["checking", "upToDate", "checking", "upToDate"]);
    expect(world.reloads).toEqual([]);
  });

  test.each([
    { refused: "failedHereBefore", says: "Update failed" },
    { refused: "refusedByThisBuild", says: "Update refused" },
    { refused: "rollBack", says: "Rollback ready" },
  ] as const)("it is up to date only when the server has nothing newer, never when $refused", async ({ refused, says }) => {
    const { world, boot } = phone({ offered: undefined, refused });
    await boot().run();
    expect({ last: updateStatusText(world.statuses.at(-1)!), reloads: world.reloads }).toEqual({ last: says, reloads: [] });
  });

  test("each return to the front checks again, and finds a version published meanwhile", async () => {
    const { world, boot } = phone({ offered: undefined });
    const updater = boot();
    await updater.run();
    world.offered = "new";
    await updater.run();
    expect(world.reloads).toEqual(["new"]);
  });

  test("calls made while one runs join it", async () => {
    const { world, boot } = phone({ offered: "new" });
    const updater = boot();
    await Promise.all([updater.run(), updater.run(), updater.run()]);
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: ["new"] });
  });
});

describe("it never restarts while something holds it", () => {
  test("it waits, says so, and restarts when the last hold is released", async () => {
    const { world, boot, kinds } = phone({ offered: "new" });
    const request = world.holds.take(), form = world.holds.take();
    await boot().run();
    expect(kinds()).toEqual(["checking", "downloading", "waiting"]);
    request.release();
    await settle();
    expect(world.reloads).toEqual([]);
    form.release();
    await settle();
    expect(world.reloads).toEqual(["new"]);
  });

  test("a hold taken while the restart is being written down still stops it, and its release still lets it happen once", async () => {
    const { world, boot, kinds } = phone({ offered: "new" });
    let late: { release(): void } | undefined;
    world.duringSave = () => { late = world.holds.take(); };
    await boot().run();
    expect({ reloads: world.reloads, last: kinds().at(-1) }).toEqual({ reloads: [], last: "waiting" });
    late!.release();
    await settle();
    expect(world.reloads).toEqual(["new"]);
  });

  test("checks made while it waits download nothing again and restart nothing", async () => {
    const { world, boot } = phone({ offered: "new" });
    const hold = world.holds.take();
    const updater = boot();
    for (let i = 0; i < 5; i++) await updater.run();
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: [] });
    hold.release();
    await settle();
    expect(world.reloads).toEqual(["new"]);
  });

  test("releasing a hold twice, or one nobody waits for, restarts nothing", async () => {
    const { world, boot } = phone({ offered: undefined });
    const first = world.holds.take(), second = world.holds.take();
    await boot().run();
    first.release();
    first.release();
    expect(world.holds.held()).toBe(true);
    second.release();
    await settle();
    expect(world.reloads).toEqual([]);
  });

  test("a passkey prompt holds until it ends, however it ends", async () => {
    let during = false;
    await withoutRestart(async () => { during = appHolds.held(); });
    expect({ during, after: appHolds.held() }).toEqual({ during: true, after: false });
    await expect(withoutRestart(async () => { throw new Error("closed"); })).rejects.toThrow("closed");
    expect(appHolds.held()).toBe(false);
  });
});

describe("it never loops", () => {
  test("an update that fails to launch is restarted into once, however many launches and returns follow", async () => {
    const { world, boot, kinds } = phone({ offered: "broken" });
    for (let launch = 0; launch < 10; launch++) {
      const updater = boot();
      await updater.run();
      if (launch > 0) await updater.run();
    }
    expect(world.reloads).toEqual(["broken"]);
    expect(kinds().at(-1)).toBe("triedBefore");
  });

  test("the version after a broken one is still taken", async () => {
    const { world, boot } = phone({ offered: "fixed", restarted: ["broken"] });
    await boot().run();
    expect({ reloads: world.reloads, restarted: world.restarted }).toEqual({ reloads: ["fixed"], restarted: ["fixed", "broken"] });
  });

  test("a restart that can't be written down first is not made", async () => {
    const { world, boot, kinds } = phone({ offered: "new" });
    world.saveFails = true;
    await boot().run();
    expect({ reloads: world.reloads, last: kinds().at(-1) }).toEqual({ reloads: [], last: "failed" });
  });

  test("a restart that fails is not repeated by later checks or releases", async () => {
    const { world, boot } = phone({ offered: "new" });
    world.reloadFails = true;
    const updater = boot();
    await updater.run();
    await updater.run();
    world.holds.take().release();
    await settle();
    await boot().run();
    expect(world.reloads).toEqual(["new"]);
  });

  test("only the latest restarts are kept, the newest first", async () => {
    const { world, boot } = phone({ offered: "new", restarted: Array.from({ length: 30 }, (_, i) => `u${i}`) });
    await boot().run();
    expect({ first: world.restarted[0], kept: world.restarted.length }).toEqual({ first: "new", kept: 20 });
  });
});

describe("a failed check or download changes nothing but the line", () => {
  test.each([
    { name: "offline", set: { checkFails: "Unable to resolve host \"u.expo.dev\"" }, failed: { step: "check", noConnection: true }, line: "Offline" },
    { name: "a check the server refuses", set: { checkFails: "HTTP response error 503" }, failed: { step: "check", noConnection: false }, line: "Check failed" },
    { name: "a download that breaks off", set: { fetchFails: "unexpected end of stream" }, failed: { step: "download", noConnection: false }, line: "Download failed" },
    { name: "a download that loses the network", set: { fetchFails: "Network is unreachable" }, failed: { step: "download", noConnection: true }, line: "Offline" },
    { name: "a download with nothing in it", set: { downloads_ok: false }, failed: { step: "download", noConnection: false }, line: "Download failed" },
  ])("$name", async ({ set, failed, line }) => {
    const { world, boot } = phone({ offered: "new" });
    Object.assign(world, set);
    await boot().run();
    expect({ last: world.statuses.at(-1), reloads: world.reloads, restarted: world.restarted }).toEqual({ last: { kind: "failed", ...failed } as UpdateStatus, reloads: [], restarted: [] });
    expect(updateStatusText(world.statuses.at(-1)!)).toBe(line);
    Object.assign(world, { checkFails: undefined, fetchFails: undefined, downloads_ok: true });
    await boot().run();
    expect(world.reloads).toEqual(["new"]);
  });
});

describe("whether a failure says there is no connection", () => {
  test.each([
    { name: "airplane mode, as Android says it", said: "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected.\n→ Caused by: Failed to check for update: Failed to download remote update: Unable to resolve host \"u.expo.dev\": No address associated with hostname: android_getaddrinfo failed: EAI_NODATA (No address associated with hostname)", noConnection: true },
    { name: "a network that goes nowhere", said: "Failed to connect: connect failed: ENETUNREACH (Network is unreachable)", noConnection: true },
    { name: "a network that went away", said: "Software caused connection abort", noConnection: true },
    { name: "an iPhone offline", said: "The Internet connection appears to be offline.", noConnection: true },
    { name: "a timeout", said: "timeout", noConnection: false },
    { name: "a refusal by the update server", said: "Failed to check for update: HTTP response error 503", noConnection: false },
    { name: "a server that is down", said: "Failed to connect to u.expo.dev/203.0.113.9:443: ECONNREFUSED (Connection refused)", noConnection: false },
  ])("$name: $noConnection", ({ said, noConnection }) => {
    expect(saysNoConnection(new Error(said))).toBe(noConnection);
    expect(saysNoConnection(said)).toBe(noConnection);
  });
});

test("a finished check is named for the check-in, and one still going is not", () => {
  expect([
    { kind: "notChecked" }, { kind: "checking" }, { kind: "downloading" }, { kind: "restarting" }, { kind: "waiting" }, { kind: "upToDate" },
    { kind: "triedBefore" }, { kind: "notTaken", why: "failedHereBefore" }, { kind: "failed", step: "check", noConnection: false }, { kind: "failed", step: "download", noConnection: true },
  ].map((status) => finishedCheckOf(status as UpdateStatus))).toEqual([
    undefined, undefined, undefined, undefined, "waiting", "upToDate", "triedBefore", "failedHereBefore", "checkFailed", "offline",
  ]);
});

test("the line says each state in words", () => {
  expect([
    { kind: "notChecked" }, { kind: "checking" }, { kind: "downloading" }, { kind: "waiting" }, { kind: "restarting" }, { kind: "upToDate" }, { kind: "triedBefore" },
    { kind: "notTaken", why: "failedHereBefore" }, { kind: "notTaken", why: "refusedByThisBuild" }, { kind: "notTaken", why: "rollBack" }, { kind: "failed", step: "restart", noConnection: false },
  ].map((status) => updateStatusText(status as UpdateStatus))).toEqual([
    undefined, "Checking", "Downloading", "Update ready", "Restarting", "Up to date", "Update failed", "Update failed", "Update refused", "Rollback ready", "Restart failed",
  ]);
});
