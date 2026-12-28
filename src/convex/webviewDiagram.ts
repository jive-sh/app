import { Effect } from "effect";
import { fromAccessTokenAnswer, type AccessTokenAnswer } from "./accessToken";
import { DiagramClient } from "./diagramClient";
import { AccessTokenUnreachable } from "./errors";
import { makeSignedInServer } from "./signedInServers/signedInServer";

/**
 * What the diagram in the app's webview reads the organization's server with. A webview runs apart from the app, so it
 * holds a connection of its own, under the same rules, and asks the app for each token.
 */
export function openWebviewDiagramClient({
  organization,
  url,
  getAccessToken,
}: {
  readonly organization: string;
  readonly url: string;
  readonly getAccessToken: () => Promise<AccessTokenAnswer>;
}): DiagramClient {
  const server = Effect.runSync(
    makeSignedInServer({
      name: organization,
      url,
      authMode: "sessionToken",
      *requestToken() {
        return yield* fromAccessTokenAnswer(yield* Effect.tryPromise({ try: getAccessToken, catch: (cause) => new AccessTokenUnreachable({ cause }) }));
      },
      // The app asked for the token (`accessTokenFor`) and deleted its copies when it was refused. There are none here.
      refused: function* () {},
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
