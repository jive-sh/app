import { expect, test } from "bun:test";
import { Option } from "effect";
import { createAppUpdate } from "./appUpdate";
import { createHolds } from "./holds";
import { getUpdateText } from "./updater";

/** An app whose update server offers a version, drawn, closed and drawn again by Android while its code runs on. */

const SETTLE_MS = 5;
const settle = () => Bun.sleep(10 * SETTLE_MS);

function runApp() {
  const phone = { active: true, downloads: 0, restarted: new Array<string>(), restarts: new Array<string>(), reported: new Array<string>() };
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
  });
  const become = (state: string) => {
    phone.active = state === "active";
    for (const listener of stateListeners) listener(state);
  };
  /** Draws the app as its screen does, and answers how Android closes it. */
  const draw = (look: string) => {
    const close = appUpdate.onChange(() => {});
    appUpdate.drawnIn(look);
    return close;
  };
  return { phone, holds, appUpdate, become, draw };
}

test("Android closing the app and drawing it again leaves nothing that holds off the update, which is restarted into once", async () => {
  const { phone, holds, appUpdate, become, draw } = runApp();
  const saving = holds.take("save");
  const close = draw("light");
  await settle();
  expect(getUpdateText(appUpdate.getStatus())).toEqual(Option.some("Update ready"));
  expect(phone.reported).toEqual(["waiting:save"]);

  become("background");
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

test("the app leaving the front before it settles holds off the check and the restart", async () => {
  const { phone, holds, become, draw } = runApp();
  draw("light");
  become("background");
  await settle();
  expect(phone.downloads).toBe(0);
  expect(holds.getHolding()).toEqual(["background"]);
  become("active");
  await settle();
  expect(phone.restarts).toEqual(["new in light"]);
});
