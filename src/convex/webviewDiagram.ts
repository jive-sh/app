import { Effect } from "effect";
import { CONNECTION_ANSWER_LIMITS } from "./answerLimits";
import { DiagramClient, type DiagramSession } from "./diagramClient";
import { AccessTokenUnreachable, NoSession } from "./errors";
import { makeSignedInServer } from "./signedInServers/signedInServer";

/**
 * What the diagram in the app's webview reads the organization's server with. A webview runs apart from the app, so it
 * holds a connection of its own, under the same rules, and asks the app for each token.
 */
export function openWebviewDiagramClient({
  organization,
  url,
  getOrgSessionToken,
}: {
  readonly organization: string;
  readonly url: string;
  readonly getOrgSessionToken: () => Promise<DiagramSession>;
}): DiagramClient {
  const server = Effect.runSync(
    makeSignedInServer({
      name: organization,
      url,
      auth: {
        kind: "organization",
        *session() {
          const session = yield* Effect.tryPromise({
            try: getOrgSessionToken,
            catch: (cause) => new AccessTokenUnreachable({ cause }),
          });
          if (session._tag === "SignedOut") return yield* Effect.fail(new NoSession());
          return session.sessionToken;
        },
      },
      limits: CONNECTION_ANSWER_LIMITS,
    }),
  );
  return new DiagramClient({
    url,
    server,
    onClose: () => {
      Effect.runFork(Effect.gen(() => server.close()));
    },
  });
}
