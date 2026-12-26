import { Effect } from "effect";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The web export the deploy uploads (`jive:cicd:build` writes it), served on `localhost` the way EAS Hosting serves
 * it: a file when one exists at the path, otherwise `index.html` (`expo.web.output: "single"`).
 */
export const PRODUCTION_WEB_EXPORT = resolve(import.meta.dir, "../../dist/web/Production");

export const serveWebsite = Effect.fn(function* () {
  if (!existsSync(resolve(PRODUCTION_WEB_EXPORT, "index.html"))) {
    return yield* Effect.fail(`No web export at ${PRODUCTION_WEB_EXPORT}; run jive:cicd:build first`);
  }
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        hostname: "localhost",
        async fetch(request) {
          const path = decodeURIComponent(new URL(request.url).pathname);
          const file = Bun.file(resolve(PRODUCTION_WEB_EXPORT, `.${path}`));
          if (path !== "/" && !path.includes("..") && (await file.exists())) return new Response(file);
          return new Response(Bun.file(resolve(PRODUCTION_WEB_EXPORT, "index.html")), { headers: { "content-type": "text/html" } });
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  const { origin, host } = server.url;
  return { origin, domain: host };
});
