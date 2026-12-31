import { Effect } from "effect";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const webExport = (environment: string) => resolve(import.meta.dir, "../../dist/web", environment);
const isBuilt = (directory: string) => existsSync(resolve(directory, "index.html"));

/**
 * The web export the deploy uploads (`jive:cicd:build` writes it), served on `localhost` the way EAS Hosting serves
 * it: a file when one exists at the path, otherwise `index.html` (`expo.web.output: "single"`).
 *
 * It must talk to the server of the installed `@jive-sh/server-client`, which is the one the tests stand in for. A pull
 * request's build writes the preview last and leaves the preview's client installed, so its preview is what is tested.
 */
const WEB_EXPORT = isBuilt(webExport("Preview")) ? webExport("Preview") : webExport("Production");

export const serveWebsite = Effect.fn(function* () {
  if (!isBuilt(WEB_EXPORT)) {
    return yield* Effect.fail(`No web export at ${WEB_EXPORT}; run jive:cicd:build first`);
  }
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        hostname: "localhost",
        async fetch(request) {
          const path = decodeURIComponent(new URL(request.url).pathname);
          const file = Bun.file(resolve(WEB_EXPORT, `.${path}`));
          if (path !== "/" && !path.includes("..") && (await file.exists())) return new Response(file);
          return new Response(Bun.file(resolve(WEB_EXPORT, "index.html")), { headers: { "content-type": "text/html" } });
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  const { origin, host } = server.url;
  return { origin, domain: host };
});
