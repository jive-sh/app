import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import type { Passkey } from "../src/session";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const session = "keychain-fixture";
const legacyKey = "legacy-key-must-stay-hidden";
const isCall = Schema.is(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Unknown) }));
const isRename = Schema.is(Schema.Struct({
  sessionToken: Schema.Literal(session), passkeyId: Schema.Literal("first"), name: Schema.String,
}));
const isRemoval = Schema.is(Schema.Struct({ sessionToken: Schema.Literal(session), passkeyId: Schema.Literal("second") }));

test.each([
  { name: "a passkeys-only response", extra: {} },
  { name: "a legacy response", extra: { sshPublicKey: legacyKey } },
])("Keychain manages only passkeys with $name", async ({ name, extra }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const changes: string[] = [];
    const unexpectedCalls: string[] = [];
    let first: Passkey = { passkeyId: "first", name: "Laptop", addedAt: 0, usedByThisDevice: true };
    const second: Passkey = { passkeyId: "second", name: "Phone", addedAt: 0, usedByThisDevice: false };
    yield* inBrowser("serve the account and its passkeys from fixtures", () => page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return await route.continue();
      if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
      if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
      const body: unknown = request.postDataJSON();
      if (!isCall(body)) return await route.abort();
      const path = body.path.replace(".js:", ":");
      const args = body.args[0];
      let value: unknown;
      switch (path) {
        case "sessions:renew": value = { username: "fixture-account", sessionExpiresAt: Date.now() + 60_000 }; break;
        case "accounts:me": value = { username: "fixture-account", createdAt: 0, passkeys: [] }; break;
        case "accounts:preferences": value = {}; break;
        case "keychain:list": value = { ...extra, passkeys: [first, second] }; break;
        case "keychain:renamePasskey":
          if (url.pathname !== "/api/mutation" || !isRename(args)) return await route.abort();
          changes.push(path);
          first = { ...first, name: args.name };
          value = null;
          break;
        case "keychain:removePasskeyChallenge":
          if (url.pathname !== "/api/action" || !isRemoval(args)) return await route.abort();
          changes.push(path);
          value = { options: { challenge: "fixture" }, endsSessions: [{ deviceId: "other", name: "Old phone", thisDevice: false }] };
          break;
        default:
          unexpectedCalls.push(path);
          return await route.abort();
      }
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    }));
    yield* inBrowser(name, async () => {
      await page.addInitScript((token) => {
        sessionStorage.setItem("jive.session.token", token);
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async () => sessionStorage.setItem("fixture.clipboardWritten", "yes") },
        });
      }, session);
      await page.goto(origin + "/keychain");
      const button = (label: string) => page.getByRole("button", { name: label, exact: true });
      await button("Add a passkey").waitFor();
      expect(await page.getByRole("group", { name: /^Passkey / }).count()).toBe(2);
      expect(await page.getByText(legacyKey).count()).toBe(0);
      expect(await page.getByText("SSH key", { exact: true }).count()).toBe(0);
      expect(await page.getByLabel("SSH public key", { exact: true }).count()).toBe(0);
      expect(await page.getByRole("button", { name: /^(Copy|Copied)\b/ }).count()).toBe(0);
      await button("Rename Laptop").click();
      await page.getByLabel("Name for Laptop", { exact: true }).fill("Desk");
      await button("Save").click();
      await button("Rename Desk").waitFor();
      await button("Remove Phone").click();
      await page.getByText("Signs out: Old phone", { exact: true }).waitFor();
      await button("Remove Phone for good").waitFor();
      await button("Cancel").click();
      await button("Remove Phone").waitFor();
      expect(await page.getByRole("group", { name: /^Passkey / }).count()).toBe(2);
      expect(await page.evaluate(() => sessionStorage.getItem("fixture.clipboardWritten"))).toBeNull();
    });
    expect(changes).toEqual(["keychain:renamePasskey", "keychain:removePasskeyChallenge"]);
    expect(unexpectedCalls).toEqual([]);
    expect(pageErrors).toEqual([]);
  })));
}, 30_000);
