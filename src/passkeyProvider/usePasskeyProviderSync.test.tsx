import { afterEach, beforeEach, expect, test } from "bun:test";
import { Option } from "effect";
import { ConvexError } from "../convex/functions";
import { openApp, resetApp, returnToApp, servers, TOKEN } from "../testDoubles/drawnApp";

/** The whole app over a phone whose build has the passkey provider, and what it tells the system to offer. */

const maybeExpo = Option.fromNullishOr<unknown>(Reflect.get(globalThis, "expo"));
const synced = { organizations: "", passkeys: "" };
const NAMES = ["owned", "member-of", "left"];

beforeEach(async () => {
  Object.assign(globalThis, {
    expo: {
      ...Option.getOrElse(maybeExpo, () => ({})),
      modules: {
        JivePasskeyProvider: {
          async syncOrgMasterKey() {},
          async syncOrganizations(json: string) {
            synced.organizations = json;
          },
          async syncPasskeys(json: string) {
            synced.passkeys = json;
          },
          async clearAll() {
            Object.assign(synced, { organizations: "", passkeys: "" });
          },
          async getProviderState() {
            return { enabled: true, supportsIncrementalUpdates: true, supported: true };
          },
        },
      },
    },
  });
  await resetApp();
  servers.answer("linkedDevices:list", { activeWithinMs: 60_000, devices: [] });
  servers.answer(
    "organizations:list",
    NAMES.map((name) => ({ name, codeRepositories: [], convexServer: { hosting: "managed", url: `https://${name}.convex.cloud` } })),
  );
  servers.answerWith("organizationMemberships:list", ({ name }) => ({ role: name === "owned" ? "owner" : "member", users: [] }));
});
afterEach(() => {
  Object.assign(globalThis, { expo: Option.getOrElse(maybeExpo, () => ({})) });
});

const passkey = (credentialId: string) => ({ credentialId, publicKeySpki: "spki", rpId: "npmjs.com" });
const offered = () => ({
  organizations: [...synced.organizations.matchAll(/(?<="name":")[^"]+/g)].map(([name]) => name),
  passkeys: [...synced.passkeys.matchAll(/(?<="recordIdentifier":")[^"]+/g)].map(([id]) => id),
});

test("the system hears of owned organizations only, and of a passkey made elsewhere once the app is back at the front", async () => {
  servers.answer("keys:listPasskeys", [passkey("here")]);
  const app = await openApp();
  expect(offered()).toEqual({ organizations: ["owned"], passkeys: ["owned:here"] });
  expect(servers.asked.filter(({ name }) => name === "keys:listPasskeys")).toHaveLength(1);

  servers.answer("keys:listPasskeys", [passkey("here"), passkey("elsewhere")]);
  await app.settle();
  expect(offered().passkeys).toEqual(["owned:here"]);
  await returnToApp();
  await app.settle();
  expect(offered()).toEqual({ organizations: ["owned"], passkeys: ["owned:elsewhere", "owned:here"] });
  expect(servers.asked.some(({ args }) => args["sessionToken"] === TOKEN)).toBe(true);
  await app.close();
});

test("an organization that removed the account is offered no more", async () => {
  servers.answer("keys:listPasskeys", [passkey("here")]);
  const app = await openApp();
  expect(offered().organizations).toEqual(["owned"]);
  servers.answerWith("organizationMemberships:list", () => new ConvexError("This organization is unavailable to this account."));
  await returnToApp();
  await app.settle();
  expect(offered()).toEqual({ organizations: [], passkeys: [] });
  await app.close();
});
