import { afterEach, describe, expect, it } from "bun:test";
import { makeFetchHandler } from "../../server/handler";
import { migratedLayer } from "../../server/modules";
import { TestBindingsImpl } from "../../testing/bindings";

/**
 * The ceremony options endpoints with the real WebAuthn module. Every other API test fakes this module, so
 * nothing else would notice the library returning a value the API cannot encode: `extensions: undefined` in
 * the sign-in options made `POST /api/auth/session/options` answer 400 for every sign-in.
 */

let dispose: (() => Promise<void>) | undefined;

afterEach(async () => {
  await dispose?.();
  dispose = undefined;
});

describe("ceremony options from the real WebAuthn module", () => {
  for (const path of ["/api/auth/session/options", "/api/auth/registration/options"]) {
    it(`${path} answers with options the browser can use`, async () => {
      const handler = makeFetchHandler(migratedLayer(TestBindingsImpl.Layer));
      dispose = handler.dispose;
      const response = await handler.fetch(new Request(`http://localhost:5173${path}`, { method: "POST", headers: { "content-type": "application/json" } }));
      expect(response.status).toBe(200);
      const { options } = await response.json() as { readonly options: { readonly challenge: unknown; readonly rpId?: unknown; readonly rp?: { readonly id: unknown } } };
      expect(typeof options.challenge).toBe("string");
      expect(options.rpId ?? options.rp?.id).toBe("localhost");
    });
  }
});
