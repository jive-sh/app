import { Effect, Option, pipe, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

const readBody = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** Gets a public JSON file, its body none when the status isn't a success. Fails when nothing answers or a success isn't JSON. */
export const readJson = ({ url, cache }: { readonly url: string; readonly cache: "default" | "no-store" }) =>
  pipe(
    Effect.gen(function* () {
      const response = yield* HttpClient.get(url);
      const { status } = response;
      const isSuccess = status >= 200 && status < 300;
      return { status, maybeBody: isSuccess ? Option.some(yield* readBody(yield* response.text)) : Option.none() };
    }),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { cache }),
    // Tracing adds headers of its own, which a browser sends to another origin, such as npm's, only if that origin allows them.
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  );
