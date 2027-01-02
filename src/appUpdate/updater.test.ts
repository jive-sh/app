import { describe, expect, test } from "bun:test";
import { Array as Arr, Option } from "effect";
import { ignore } from "../ignore";
import { createHolds, HOLD_KINDS, holds as appHolds, withoutRestart } from "./holds";
import { createUpdater, getFinishedCheck, getUpdateText, saysNoConnection, type NotOffered, type UpdateStatus, type UpdateSource } from "./updater";

/** A phone whose server offers an update, and what a restart does to it. Restarting makes a new updater, as a real one does. */
interface World {
  /** The update that runs. expo-updates chooses it at each fresh start. */
  running: string;
  /** The update the server offers, none when it refuses for the reason in `refused`. */
  maybeOffered: Option.Option<string>;
  refused: NotOffered;
  restarted: ReadonlyArray<string>;
  /** What a check or a download fails with. */
  maybeCheckError: Option.Option<string>;
  maybeFetchError: Option.Option<string>;
  readFails: boolean;
  saveFails: boolean;
  reloadFails: boolean;
  downloadsNothing: boolean;
  duringCheck: () => Promise<void>;
  duringSave: () => void;
}
const NOTHING_NEWER: World = {
  running: "old",
  maybeOffered: Option.none(),
  refused: "nothingNewer",
  restarted: [],
  maybeCheckError: Option.none(),
  maybeFetchError: Option.none(),
  readFails: false,
  saveFails: false,
  reloadFails: false,
  downloadsNothing: false,
  duringCheck: async () => {},
  duringSave: () => {},
};
const offering = (updateId: string): World => ({ ...NOTHING_NEWER, maybeOffered: Option.some(updateId) });

const failWith = (maybeError: Option.Option<string>) => {
  if (Option.isSome(maybeError)) throw new Error(maybeError.value);
};

function phone(start: World) {
  const world = { ...start, downloads: 0, reloads: new Array<string>(), statuses: new Array<UpdateStatus>(), holds: createHolds() };
  const source = (): UpdateSource => ({
    maybeRunningUpdateId: Option.some(world.running),
    async check() {
      await world.duringCheck();
      failWith(world.maybeCheckError);
      return Option.match(world.maybeOffered, {
        onNone: () => ({ available: false, why: world.refused }),
        onSome: (updateId) => ({ available: true, updateId }),
      });
    },
    async fetch() {
      failWith(world.maybeFetchError);
      world.downloads++;
      return { downloaded: !world.downloadsNothing };
    },
    async reload() {
      world.reloads.push(Option.getOrThrow(world.maybeOffered));
      if (world.reloadFails) throw new Error("Could not reload application");
    },
    async readRestarted() {
      if (world.readFails) throw new Error("the keystore is locked");
      return world.restarted;
    },
    async saveRestarted(ids) {
      if (world.saveFails) throw new Error("the keystore is locked");
      world.duringSave();
      world.restarted = ids;
    },
  });
  const boot = () =>
    createUpdater({
      source: source(),
      holds: world.holds,
      onStatus: (status) => {
        world.statuses.push(status);
      },
    });
  const last = () => Arr.last(world.statuses);
  return { world, boot, last, kinds: () => world.statuses.map(({ kind }) => kind), line: () => Option.flatMap(last(), getUpdateText) };
}
const settle = () => new Promise((done) => setTimeout(done, 5));

describe("the app updates itself", () => {
  test("it checks and downloads a newer version, which waits while the app is used", async () => {
    const { world, boot, last, kinds } = phone(offering("new"));
    await boot().run();
    expect(kinds()).toEqual(["checking", "downloading", "waiting"]);
    expect({ reloads: world.reloads, last: last() }).toEqual({ reloads: [], last: Option.some({ kind: "waiting", holding: [] }) });
  });

  test("it restarts into a version downloaded before as someone returns after a long absence, without checking first", async () => {
    const { world, boot, kinds } = phone(offering("new"));
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect(kinds()).toEqual(["checking", "downloading", "waiting", "restarting"]);
    expect(world.reloads).toEqual(["new"]);
  });

  test("a check still unanswered since before the absence doesn't hold off that restart", async () => {
    const { world, boot } = phone(offering("new"));
    const updater = boot();
    await updater.run();
    world.duringCheck = () => new Promise(() => {});
    updater.run().catch(ignore);
    await updater.runAfterAbsence();
    expect(world.reloads).toEqual(["new"]);
  });

  test("a version first found on that return is downloaded in front of someone, so it waits", async () => {
    const { world, boot, kinds } = phone(offering("new"));
    await boot().runAfterAbsence();
    expect(kinds()).toEqual(["checking", "downloading", "waiting"]);
    expect(world.reloads).toEqual([]);
  });

  test("a fresh start runs the version that waited, and restarts nothing", async () => {
    const { world, boot, last } = phone(offering("new"));
    await boot().run();
    world.running = "new";
    await boot().run();
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: [] });
    expect(last()).toEqual(Option.some({ kind: "upToDate" }));
  });

  test("with nothing newer it is up to date and never restarts", async () => {
    const { world, boot, kinds } = phone(NOTHING_NEWER);
    await boot().run();
    world.maybeOffered = Option.some("old");
    await boot().runAfterAbsence();
    expect(kinds()).toEqual(["checking", "upToDate", "checking", "upToDate"]);
    expect(world.reloads).toEqual([]);
  });

  test.each([
    { refused: "failedHereBefore", says: "Update failed" },
    { refused: "refusedByThisBuild", says: "Update refused" },
    { refused: "rollBack", says: "Rollback ready" },
  ] as const)("it is up to date only when the server has nothing newer, never when $refused", async ({ refused, says }) => {
    const { world, boot, line } = phone({ ...NOTHING_NEWER, refused });
    await boot().run();
    expect({ line: line(), reloads: world.reloads }).toEqual({ line: Option.some(says), reloads: [] });
  });

  test("each return to the front checks again, and finds a version published meanwhile", async () => {
    const { world, boot, last } = phone(NOTHING_NEWER);
    const updater = boot();
    await updater.run();
    world.maybeOffered = Option.some("new");
    await updater.run();
    expect({ downloads: world.downloads, last: last() }).toEqual({ downloads: 1, last: Option.some({ kind: "waiting", holding: [] }) });
  });

  test("calls made while one runs join it", async () => {
    const { world, boot } = phone(offering("new"));
    const updater = boot();
    await Promise.all([updater.run(), updater.run(), updater.run()]);
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: [] });
  });
});

describe("it never restarts while something holds it", () => {
  test("a hold as someone returns makes it wait for the next such return, also once the hold is released", async () => {
    const { world, boot, last } = phone(offering("new"));
    const request = world.holds.take("approval"),
      form = world.holds.take("form");
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect({ reloads: world.reloads, last: last() }).toEqual({ reloads: [], last: Option.some({ kind: "waiting", holding: ["approval", "form"] }) });
    request.release();
    form.release();
    await settle();
    await updater.run();
    expect({ reloads: world.reloads, last: last() }).toEqual({ reloads: [], last: Option.some({ kind: "waiting", holding: [] }) });
    await updater.runAfterAbsence();
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: ["new"] });
  });

  test("a hold taken while the restart is being written down still stops it, and the next such return still restarts once", async () => {
    const { world, boot, last } = phone(offering("new"));
    const late: Array<{ release(): void }> = [];
    world.duringSave = () => {
      late.push(world.holds.take("form"));
    };
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect({ reloads: world.reloads, last: last() }).toEqual({ reloads: [], last: Option.some({ kind: "waiting", holding: ["form"] }) });
    expect(late.length).toBe(1);
    for (const hold of late) hold.release();
    await settle();
    expect(world.reloads).toEqual([]);
    await updater.runAfterAbsence();
    expect({ reloads: world.reloads, restarted: world.restarted }).toEqual({ reloads: ["new"], restarted: ["new"] });
  });

  test("checks made while it waits download nothing again and restart nothing", async () => {
    const { world, boot } = phone(offering("new"));
    const updater = boot();
    for (let i = 0; i < 5; i++) await updater.run();
    expect({ downloads: world.downloads, reloads: world.reloads }).toEqual({ downloads: 1, reloads: [] });
  });

  test("releasing a hold twice releases no other", () => {
    const holds = createHolds();
    const first = holds.take("form"),
      second = holds.take("form");
    first.release();
    first.release();
    expect(holds.held()).toBe(true);
    second.release();
    expect(holds.held()).toBe(false);
  });

  test("a write is waited for until it ends or the time is up, and a form not at all", async () => {
    const holds = createHolds();
    const form = holds.take("form");
    await holds.waitForWrites(60_000);
    const write = holds.take("save");
    const ended = holds.waitForWrites(60_000);
    write.release();
    await ended;
    expect(holds.getHolding()).toEqual(["form"]);
    form.release();
    holds.take("save");
    await holds.waitForWrites(1);
    expect(holds.getHolding()).toEqual(["save"]);
  });

  test("a passkey prompt holds until it ends, however it ends", async () => {
    let during = false;
    await withoutRestart("passkey", async () => {
      during = appHolds.held();
    });
    expect({ during, after: appHolds.held() }).toEqual({ during: true, after: false });
    await expect(
      withoutRestart("passkey", async () => {
        throw new Error("closed");
      }),
    ).rejects.toThrow("closed");
    expect(appHolds.held()).toBe(false);
  });
});

describe("it never loops", () => {
  test("an update that fails to launch is restarted into once, however many launches and returns follow", async () => {
    const { world, boot, last } = phone(offering("broken"));
    for (let launch = 0; launch < 10; launch++) {
      const updater = boot();
      await updater.run();
      await updater.runAfterAbsence();
    }
    expect(world.reloads).toEqual(["broken"]);
    expect(last()).toEqual(Option.some({ kind: "triedBefore" }));
  });

  test("the version after a broken one is still taken", async () => {
    const { world, boot } = phone({ ...offering("fixed"), restarted: ["broken"] });
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect({ reloads: world.reloads, restarted: world.restarted }).toEqual({ reloads: ["fixed"], restarted: ["fixed", "broken"] });
  });

  test.each([
    { name: "written down first", set: { saveFails: true } },
    { name: "looked up first", set: { readFails: true } },
  ])("a restart that can't be $name is not made, and a check before it only says that the version waits", async ({ set }) => {
    const { world, boot, last } = phone(offering("new"));
    Object.assign(world, set);
    const updater = boot();
    await updater.run();
    expect(last()).toEqual(Option.some({ kind: "waiting", holding: [] }));
    await updater.runAfterAbsence();
    expect({ reloads: world.reloads, last: last() }).toEqual({ reloads: [], last: Option.some({ kind: "failed", step: "restart", noConnection: false }) });
  });

  test("a restart that fails is not repeated by later checks or returns", async () => {
    const { world, boot, last } = phone(offering("new"));
    world.reloadFails = true;
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect(last()).toEqual(Option.some({ kind: "failed", step: "restart", noConnection: false }));
    await updater.run();
    await updater.runAfterAbsence();
    await boot().runAfterAbsence();
    expect(world.reloads).toEqual(["new"]);
  });

  test("only the latest restarts are kept, the newest first", async () => {
    const { world, boot } = phone({ ...offering("new"), restarted: Array.from({ length: 30 }, (_, i) => `u${i}`) });
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect({ first: world.restarted.slice(0, 2), kept: world.restarted.length }).toEqual({ first: ["new", "u0"], kept: 20 });
  });
});

describe("a failed check or download changes nothing but the line", () => {
  test.each([
    {
      name: "offline",
      set: { maybeCheckError: Option.some('Unable to resolve host "u.expo.dev"') },
      failed: { step: "check", noConnection: true },
      line: "Offline",
    },
    {
      name: "a check the server refuses",
      set: { maybeCheckError: Option.some("HTTP response error 503") },
      failed: { step: "check", noConnection: false },
      line: "Check failed",
    },
    {
      name: "a download that breaks off",
      set: { maybeFetchError: Option.some("unexpected end of stream") },
      failed: { step: "download", noConnection: false },
      line: "Download failed",
    },
    {
      name: "a download that loses the network",
      set: { maybeFetchError: Option.some("Network is unreachable") },
      failed: { step: "download", noConnection: true },
      line: "Offline",
    },
    { name: "a download with nothing in it", set: { downloadsNothing: true }, failed: { step: "download", noConnection: false }, line: "Download failed" },
  ])("$name", async ({ set, failed, line }) => {
    const { world, boot, last, line: shown } = phone(offering("new"));
    Object.assign(world, set);
    await boot().run();
    expect<unknown>({ last: last(), reloads: world.reloads, restarted: world.restarted }).toEqual({
      last: Option.some({ kind: "failed", ...failed }),
      reloads: [],
      restarted: [],
    });
    expect(shown()).toEqual(Option.some(line));
    Object.assign(world, { maybeCheckError: Option.none(), maybeFetchError: Option.none(), downloadsNothing: false });
    const updater = boot();
    await updater.run();
    await updater.runAfterAbsence();
    expect(world.reloads).toEqual(["new"]);
  });
});

describe("whether a failure says there is no connection", () => {
  test.each([
    {
      name: "airplane mode, as Android says it",
      said: "Call to function 'ExpoUpdates.checkForUpdateAsync' has been rejected.\n→ Caused by: Failed to check for update: Failed to download remote update: Unable to resolve host \"u.expo.dev\": No address associated with hostname: android_getaddrinfo failed: EAI_NODATA (No address associated with hostname)",
      noConnection: true,
    },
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

interface Said {
  readonly status: UpdateStatus;
  /** What the version line says, and what the device's check-in names. */
  readonly maybeLine: Option.Option<string>;
  readonly maybeOutcome: Option.Option<string>;
}
const going = (status: UpdateStatus, line: string): Said => ({ status, maybeLine: Option.some(line), maybeOutcome: Option.none() });
const ended = (status: UpdateStatus, line: string, outcome: string): Said => ({ status, maybeLine: Option.some(line), maybeOutcome: Option.some(outcome) });

test.each<Said>([
  { status: { kind: "notChecked" }, maybeLine: Option.none(), maybeOutcome: Option.none() },
  going({ kind: "checking" }, "Checking"),
  going({ kind: "downloading" }, "Downloading"),
  going({ kind: "restarting" }, "Restarting"),
  ended({ kind: "waiting", holding: [] }, "Update ready", "waiting:longAbsence"),
  ended({ kind: "waiting", holding: ["form"] }, "Update ready", "waiting:form"),
  ended({ kind: "waiting", holding: ["background", "passkey"] }, "Update ready", "waiting:background,passkey"),
  ended({ kind: "upToDate" }, "Up to date", "upToDate"),
  ended({ kind: "triedBefore" }, "Update failed", "triedBefore"),
  ended({ kind: "notTaken", why: "failedHereBefore" }, "Update failed", "failedHereBefore"),
  ended({ kind: "notTaken", why: "refusedByThisBuild" }, "Update refused", "refusedByThisBuild"),
  ended({ kind: "notTaken", why: "rollBack" }, "Rollback ready", "rollBack"),
  ended({ kind: "failed", step: "check", noConnection: false }, "Check failed", "checkFailed"),
  ended({ kind: "failed", step: "restart", noConnection: false }, "Restart failed", "restartFailed"),
  ended({ kind: "failed", step: "download", noConnection: true }, "Offline", "offline"),
])("the line says $status in words, and a finished check is named for the check-in", ({ status, maybeLine, maybeOutcome }) => {
  expect(getUpdateText(status)).toEqual(maybeLine);
  expect(getFinishedCheck(status)).toEqual(maybeOutcome);
});

describe("what an update waits for", () => {
  test("is each kind once, and only while one of it holds", () => {
    const holds = createHolds();
    const form = holds.take("form"),
      another = holds.take("form"),
      passkey = holds.take("passkey");
    expect(holds.getHolding()).toEqual(["passkey", "form"]);
    passkey.release();
    form.release();
    expect(holds.getHolding()).toEqual(["form"]);
    another.release();
    expect(holds.getHolding()).toEqual([]);
  });

  test("fits in the 80 characters the server keeps, with every kind holding", () => {
    const outcome = Option.getOrThrow(getFinishedCheck({ kind: "waiting", holding: HOLD_KINDS }));
    expect(outcome).toBe("waiting:background,passkey,approval,signIn,signOut,addPhone,form,save,place");
    expect(outcome.length).toBeLessThanOrEqual(80);
  });
});
