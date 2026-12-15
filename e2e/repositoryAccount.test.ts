import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import type { RepositoryAccount } from "../src/organizationConnectorsData";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { chooseGitHub, fixtureGitHubGroup, publicIndex } from "./support/connectorGroups";
import { serveWebsite } from "./support/website";

const isCall = Schema.is(Schema.Struct({ path: Schema.String, args: Schema.Array(Schema.Unknown) }));
const isIndex = Schema.is(Schema.Struct({ kind: Schema.String }));

test("an owner assigns an unassigned repository only after clicking Use this account", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    const organization = "fixture-org";
    const groups = fixtureGitHubGroup({ connected: true, owner: true });
    const category = groups.categories[0]!;
    const connector = category.connectors[0]!;
    const { connectionId } = connector.connections[0]!;
    let repository: RepositoryAccount = { id: "repo-42", name: "fixture-org/source", connectionId: null };
    const writes: unknown[] = [];

    yield* inBrowser("serve the owner's connected account and unassigned repository", async () => {
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ headers, json: { status: "recorded" } });
        const body: unknown = request.postDataJSON();
        if (!isCall(body)) return await route.abort();
        const args = body.args[0];
        let value: unknown;
        switch (body.path.replace(".js:", ":")) {
          case "sessions:renew": value = { username: "owner", sessionExpiresAt: Date.now() + 60_000 }; break;
          case "accounts:me": value = { username: "owner", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = {}; break;
          case "organizations:list":
            value = [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
            break;
          case "organizations:accessToken": value = { token: "fixture-access", expiresAt: Date.now() + 60_000 }; break;
          case "organizationMemberships:list": value = { role: "owner", users: [] }; break;
          case "organizations:requiredResources": value = []; break;
          case "packageIndex:list":
            if (!isIndex(args)) return await route.abort();
            value = publicIndex(args.kind);
            break;
          case "connectors:groups":
            value = { ...groups, categories: [{ ...category, connectors: [{ ...connector, repositories: [repository] }] }] };
            break;
          case "repositoryAccounts:reassign":
            writes.push({ operation: url.pathname, args });
            repository = { ...repository, connectionId };
            value = true;
            break;
          default: return await route.abort();
        }
        await route.fulfill({ headers, json: { status: "success", value, logLines: [] } });
      });
      await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "fixture-session"));
      await page.goto(origin + "/organizations?name=" + organization);
      await chooseGitHub(page);
    });

    const picker = page.getByRole("button", { name: "Use this account for", exact: true });
    const confirm = page.getByRole("button", { name: "Use this account", exact: true });
    yield* inBrowser("review the shared account choice without saving it", async () => {
      await picker.getByText("Choose a repository", { exact: true }).waitFor();
      expect(await confirm.count()).toBe(0);
      expect(writes).toEqual([]);
      await picker.click();
      await page.getByRole("button", { name: repository.name, exact: true }).click();
      await picker.getByText(repository.name, { exact: true }).waitFor();
      await page.getByText(/shared across the repository.*CI jobs that use this setting.*grants no permissions/).waitFor();
      await confirm.waitFor();
      expect(writes).toEqual([]);
    });

    yield* inBrowser("confirm once and see the repository under Used by", async () => {
      await confirm.click();
      await picker.waitFor({ state: "detached" });
      await page.getByText(repository.name, { exact: true }).waitFor();
      expect(writes).toEqual([{ operation: "/api/mutation", args: { mount: connector.mount, repositoryId: repository.id, connectionId } }]);
    });
    expect(pageErrors).toEqual([]);
  })));
}, 45_000);
