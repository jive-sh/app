import { afterEach, describe, expect, it } from "bun:test";
import { makeTestApi, type TestApi } from "../testing/harness";

/**
 * How a request finds the API, in both of the modes a deployment can be configured in: one host serving the
 * website and the API, or the API on a host of its own.
 *
 * The rule under test is that `/api` works relative to whichever host served the page, in both modes, so the
 * browser client needs no configuration and makes no cross-origin request — while the API host remains a
 * public entry point that does answer cross-origin callers.
 */

let api: TestApi | undefined;

afterEach(async () => {
  await api?.dispose();
  api = undefined;
});

describe("same-origin deployment", () => {
  it("serves the API under /api and adds no cross-origin headers", async () => {
    api = makeTestApi();
    const response = await api.raw("GET", "/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("hands anything outside /api to the asset binding", async () => {
    api = makeTestApi();
    // The test environment serves no assets, so reaching them is what a 404 from here means.
    const response = await api.raw("GET", "/dashboard");
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("serves no assets");
  });
});

describe("split-origin deployment", () => {
  it("serves the API on its own host, labelled for the website origin", async () => {
    api = makeTestApi({ splitOrigin: true });
    const response = await api.raw("GET", "/api/health", { host: "api.jive.test" });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://jive.test");
    expect(response.headers.get("vary")).toBe("origin");
  });

  it("answers a preflight on the API host without running the endpoint", async () => {
    api = makeTestApi({ splitOrigin: true });
    const response = await api.raw("OPTIONS", "/api/auth/session", {
      host: "api.jive.test",
      origin: "https://jive.test",
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toContain("authorization");
  });

  it("still serves /api on the website host, with no cross-origin headers", async () => {
    api = makeTestApi({ splitOrigin: true });
    // This is what the browser client uses: relative to the page's own host, so never cross-origin.
    const response = await api.raw("GET", "/api/health", { host: "jive.test" });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("hands the website host's other paths to the asset binding", async () => {
    api = makeTestApi({ splitOrigin: true });
    const response = await api.raw("GET", "/", { host: "jive.test" });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("serves no assets");
  });
});

describe("construction", () => {
  it("does no work until the first request", async () => {
    // Workers forbid I/O in global scope, and the Worker entry calls this at module load. Anything that
    // touches a binding here — building the layer, running the migration — fails in production while
    // working locally, so the regression this guards is invisible in local development.
    const { makeFetchHandler } = await import("./handler");
    const { migratedLayer } = await import("./modules");
    const { TestBindingsImpl } = await import("../testing/bindings");
    const { FakeWebAuthnImpl } = await import("../testing/webauthn");

    let touched = false;
    const watched = migratedLayer(TestBindingsImpl.Layer, FakeWebAuthnImpl.Layer);
    const handler = makeFetchHandler(
      new Proxy(watched, {
        get: (target, property, receiver) => {
          touched = true;
          return Reflect.get(target, property, receiver) as unknown;
        },
      }),
    );

    expect(touched).toBe(false);
    await handler.dispose();
  });
});
