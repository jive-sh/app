import { Effect, Option, pipe } from "effect";
import { ABSENT } from "../../src/testDoubles/absent";
import { readPostedCall } from "./postedCall";

/** More than any window's list shows at once, so each one cuts the list off. */
export const LISTED_WORKFLOWS = Array.from({ length: 12 }, (_, index) => `exampleWorkflow${index + 1}`);

/** What an organization's own server answers a member on the Workflows tab, none of its workflows registered yet. */
const ANSWERS: Readonly<Record<string, unknown>> = {
  "connectors:groups": { canConnect: false, categories: [] },
  "workflowView:list": LISTED_WORKFLOWS.map((name) => ({ name, usesAgents: false, usesCode: true, registered: ABSENT })),
  "workflowView:workflowPause": false,
  "workflowView:spendingLimit": { limit: ABSENT, reading: ABSENT, failedSince: ABSENT, holds: false },
};

/** An organization's own server on this machine, which a page asks through `installFixtureSocket`. Gives its address. */
export const serveWorkflowList = Effect.fn(function* () {
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
          if (request.method === "OPTIONS") return new Response("", { status: 204, headers });
          return pipe(
            readPostedCall(await request.text()),
            Option.flatMap(({ name }) => Option.fromUndefinedOr(ANSWERS[name])),
            Option.match({
              onNone: () => Response.json({ status: "error", errorMessage: "No answer to this call" }, { headers }),
              onSome: (value) => Response.json({ status: "success", value }, { headers }),
            }),
          );
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  return server.url.origin;
});
