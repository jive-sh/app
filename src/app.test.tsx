import { beforeEach, expect, test } from "bun:test";
import { openApp, resetApp, servers } from "./testDoubles/drawnApp";

beforeEach(resetApp);

test("signed out, the app opens on signing in", async () => {
  const app = await openApp({ signedIn: false });
  expect(app.tree()).toMatchSnapshot();
  await app.close();
});

test("signed in, the app opens on Sessions", async () => {
  servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: [] });
  const app = await openApp();
  expect(app.tree()).toMatchSnapshot();
  await app.close();
});
