import { Effect, FileSystem, Layer, Path, pipe } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/unstable/http";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { api, layer as apiLayer } from "../api";
import { effunct } from "effective-modules";
import { appModules } from "../modules";
import type { AppServices } from "./modules";

/**
 * Turns the API into a web `fetch` handler over a given set of modules.
 *
 * A Worker has no filesystem, so the platform services the router expects are stubbed out; every endpoint
 * returns a value and none of them serves a file. Tests build their handler through this same function,
 * so what they exercise is the wiring that actually runs.
 */
export const makeWebHandler = (
  modules: Layer.Layer<AppServices, never>,
): { readonly handler: (request: Request) => Promise<Response>; readonly dispose: () => Promise<void> } => {
  const fileSystem = FileSystem.layerNoop({});
  const platform = Layer.mergeAll(
    Etag.layerWeak,
    Path.layer,
    fileSystem,
    Layer.provide(HttpPlatform.layer, fileSystem),
  );
  // `provideRequest`, not `provide`: handler requirements are per-request services, which the router
  // tracks separately from a layer's own inputs and supplies around each request.
  // Two kinds of requirement, provided two ways. The auth middleware's layer needs modules while it is
  // being built; the endpoint handlers need them around each request, which the router tracks separately.
  return HttpRouter.toWebHandler(pipe(
    Layer.provideMerge(HttpApiBuilder.layer(api), Layer.mergeAll(apiLayer, platform)),
    HttpRouter.provideRequest(modules),
    (layer) => Layer.provide(layer, modules),
  ));
};

/**
 * The Worker's `fetch`: one handler serving both faces of the deployment.
 *
 * The Worker sees every request rather than sitting behind the asset layer, because what counts as an API
 * request depends on the Host and asset routing cannot be made host-conditional.
 *
 * A request is for the API if it arrives on the API host, or if its path is under `/api` on any host.
 * The second clause is what keeps the browser client simple: `/api/...` works relative to whatever host
 * served the page, so the client needs no configuration and makes no cross-origin request, in either mode.
 * The API host is then an additional, public entry point rather than the only one.
 *
 * Cross-origin headers are added only for requests on the API host, which is where a third-party browser
 * caller would arrive. Same-origin `/api` traffic gets none, because there is nothing cross-origin about it.
 */
export const makeFetchHandler = (
  modules: Layer.Layer<AppServices, never>,
): { readonly fetch: (request: Request) => Promise<Response>; readonly dispose: () => Promise<void> } => {
  /**
   * Nothing is built until the first request.
   *
   * Workers forbid I/O in global scope, and building this layer runs the schema migration — so constructing
   * the router at module load threw "Disallowed operation called within global scope" in production while
   * working locally, because Miniflare permits it. Everything below is therefore deferred into `fetch`, and
   * both of these are memoised so the cost is paid once per isolate rather than once per request.
   */
  let started: ReturnType<typeof makeWebHandler> | undefined;
  const web = (): ReturnType<typeof makeWebHandler> => (started ??= makeWebHandler(modules));

  let resolved: Promise<Deployment> | undefined;
  const deployment = (): Promise<Deployment> => {
    resolved ??= Effect.runPromise(Effect.provide(
      effunct(function* () {
        const { website, api, sameOrigin } = yield* (yield* appModules.Secrets).origins();
        const { ASSETS } = yield* (yield* appModules.Bindings).env();
        return { website, api, sameOrigin, assets: ASSETS };
      })() as Effect.Effect<Deployment, never, AppServices>,
      modules,
    ));
    return resolved;
  };

  return {
    dispose: async (): Promise<void> => {
      await started?.dispose();
    },
    fetch: async (request: Request): Promise<Response> => {
      const { handler } = web();
      const { website, api, sameOrigin, assets } = await deployment();
      const url = new URL(request.url);
      const onApiHost = !sameOrigin && url.host === api;
      if (!onApiHost && !url.pathname.startsWith("/api")) return assets.fetch(request);

      const allowed = onApiHost ? originOf(website) : undefined;
      if (allowed !== undefined && request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(allowed) });
      }

      const response = await handler(request);
      if (allowed === undefined) return response;

      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(corsHeaders(allowed))) headers.set(name, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
  };
};

interface Deployment {
  readonly website: string;
  readonly api: string;
  readonly sameOrigin: boolean;
  readonly assets: { fetch(request: Request): Promise<Response> };
}

/**
 * Exactly one origin is allowed — the website this deployment serves — so there is no origin reflection and
 * nothing to get wrong. Credentials are not allowed because none are sent: callers hold bearer tokens, not
 * cookies, which is also why `authorization` has to be an allowed request header.
 */
const corsHeaders = (origin: string): Record<string, string> => ({
  "access-control-allow-origin": origin,
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
  vary: "origin",
});

const originOf = (host: string): string =>
  host === "localhost" || host.startsWith("localhost:") || host.startsWith("127.0.0.1")
    ? `http://${host}`
    : `https://${host}`;
