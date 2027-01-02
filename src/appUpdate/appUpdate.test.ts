import { expect, test } from "bun:test";
import { Option } from "effect";
import { createAppUpdate, LONG_ABSENCE_MS } from "./appUpdate";
import { createHolds } from "./holds";
import { getUpdateText } from "./updater";

/** An app whose update server offers a version, drawn, closed and drawn again by Android while its code runs on. */

const SETTLE_MS = 5;
const settle = () => Bun.sleep(10 * SETTLE_MS);

function runApp() {
  const phone = { active: true, clock: 0, downloads: 0, restarted: new Array<string>(), restarts: new Array<string>(), reported: new Array<string>() };
  const stateListeners = new Set<(state: string) => void>();
  const holds = createHolds();
  const appUpdate = createAppUpdate<string>({
    source: (getLook) => ({
      maybeRunningUpdateId: Option.none(),
      check: async () => ({ available: true, updateId: "new" }),
      async fetch() {
        phone.downloads++;
        return { downloaded: true };
      },
      async reload() {
        phone.restarts.push(`${phone.restarted.join(", ")} in ${getLook()}`);
      },
      readRestarted: async () => phone.restarted,
      async saveRestarted(updateIds) {
        phone.restarted = [...updateIds];
      },
    }),
    isEnabled: true,
    holds,
    isAppActive: () => phone.active,
    onAppState: (listener) => stateListeners.add(listener),
    onFinished: (outcome) => phone.reported.push(outcome),
    settleMs: SETTLE_MS,
    now: () => phone.clock,
  });
  const become = (state: string) => {
    phone.active = state === "active";
    for (const listener of stateListeners) listener(state);
  };
  /** Leaves the app for as long as `milliseconds` by the clock, and comes back to it. */
  const beAway = (milliseconds: number) => {
    become("background");
    phone.clock += milliseconds;
    become("active");
  };
  /** Draws the app as its screen does, and answers how Android closes it. */
  const draw = (look: string) => {
    const close = appUpdate.onChange(() => {});
    appUpdate.drawnIn(look);
    return close;
  };
  return { phone, holds, appUpdate, become, beAway, draw };
}

test("an update downloaded while the app is used waits through short absences, and is restarted into after a long one", async () => {
  const { phone, appUpdate, beAway, draw } = runApp();
  draw("light");
  await settle();
  expect({ downloads: phone.downloads, restarts: phone.restarts, reported: phone.reported }).toEqual({
    downloads: 1,
    restarts: [],
    reported: ["waiting:longAbsence"],
  });
  for (let absence = 0; absence < 2; absence++) {
    beAway(LONG_ABSENCE_MS - 1);
    await settle();
  }
  expect(phone.restarts).toEqual([]);
  expect(getUpdateText(appUpdate.getStatus())).toEqual(Option.some("Update ready"));
  beAway(LONG_ABSENCE_MS);
  await settle();
  expect({ downloads: phone.downloads, restarts: phone.restarts }).toEqual({ downloads: 1, restarts: ["new in light"] });
});

test("a form open on the return from a long absence makes the update wait for the next one, also once the form is closed", async () => {
  const { phone, holds, appUpdate, beAway, draw } = runApp();
  draw("light");
  await settle();
  const form = holds.take("form");
  beAway(LONG_ABSENCE_MS);
  await settle();
  expect(phone.reported).toEqual(["waiting:longAbsence", "waiting:form"]);
  form.release();
  await settle();
  expect(phone.restarts).toEqual([]);
  expect(getUpdateText(appUpdate.getStatus())).toEqual(Option.some("Update ready"));
  beAway(LONG_ABSENCE_MS);
  await settle();
  expect(phone.restarts).toEqual(["new in light"]);
});

test("a write that ends just after the return from a long absence doesn't cost the restart", async () => {
  const { phone, holds, beAway, draw } = runApp();
  draw("light");
  await settle();
  const saving = holds.take("save");
  beAway(LONG_ABSENCE_MS);
  while (holds.getHolding().includes("background")) await Bun.sleep(1);
  expect(phone.restarts).toEqual([]);
  saving.release();
  await settle();
  expect(phone.restarts).toEqual(["new in light"]);
});

test("coming to the front for less than it takes to settle doesn't end a long absence", async () => {
  const { phone, beAway, draw } = runApp();
  draw("light");
  await settle();
  beAway(LONG_ABSENCE_MS);
  beAway(0);
  await settle();
  expect(phone.restarts).toEqual(["new in light"]);
});

test("being inactive without going to the background is no absence", async () => {
  const { phone, become, draw } = runApp();
  draw("light");
  await settle();
  become("inactive");
  phone.clock += LONG_ABSENCE_MS;
  become("active");
  await settle();
  expect(phone.restarts).toEqual([]);
});

test("Android closing the app and drawing it again leaves nothing that holds off the update, which is restarted into once", async () => {
  const { phone, holds, appUpdate, become, draw } = runApp();
  const saving = holds.take("save");
  const close = draw("light");
  await settle();
  expect(getUpdateText(appUpdate.getStatus())).toEqual(Option.some("Update ready"));
  expect(phone.reported).toEqual(["waiting:save"]);

  become("background");
  phone.clock += LONG_ABSENCE_MS;
  close();
  saving.release();
  await settle();
  expect(phone.restarts).toEqual([]);

  draw("dark");
  await settle();
  expect(phone.restarts).toEqual([]);
  expect(holds.getHolding()).toEqual(["background"]);
  become("active");
  await settle();
  expect(phone.restarts).toEqual(["new in dark"]);
  expect(phone.downloads).toBe(1);
  expect(holds.getHolding()).toEqual([]);
});

test("the app leaving the front before it settles holds off the check", async () => {
  const { phone, holds, become, draw } = runApp();
  draw("light");
  become("background");
  await settle();
  expect(phone.downloads).toBe(0);
  expect(holds.getHolding()).toEqual(["background"]);
  become("active");
  await settle();
  expect({ downloads: phone.downloads, restarts: phone.restarts }).toEqual({ downloads: 1, restarts: [] });
});
