import { Effect } from "effect";
import { effunct } from "effective-modules";
import { makeFetchHandler } from "../server/handler";
import { migratedLayer } from "../server/modules";
import { SplitOriginBindingsImpl, TestBindingsImpl } from "./bindings";
import { FakeWebAuthnImpl } from "./webauthn";

/**
 * The application, assembled for a test: a fresh in-memory database, a fake authenticator, and the real
 * everything else — including the HTTP router, so a test calls the API the way a client does.
 */

/** Runs module code directly, for tests about a module rather than about the API. */
export const runModules = <Yielded extends Effect.Effect<unknown, unknown, any>, A>(
  body: () => Generator<Yielded, A, never>,
): Promise<A> =>
  Effect.runPromise(Effect.provide(
    effunct(body)() as unknown as Effect.Effect<A, never, Effect.Services<Yielded>>,
    migratedLayer(TestBindingsImpl.Layer, FakeWebAuthnImpl.Layer),
  ) as Effect.Effect<A, never, never>);

export interface ApiResponse<Body = unknown> {
  readonly status: number;
  readonly body: Body;
}

export interface CallOptions {
  readonly token?: string;
  readonly body?: unknown;
  /** Host to send to. Defaults to the website host, which is what a browser client uses. */
  readonly host?: string;
  /** Sent as `Origin`, for the cross-origin behaviour. */
  readonly origin?: string;
}

export interface TestApi {
  /** Issues a request. `token`, when given, is sent as a bearer credential. */
  readonly call: <Body = unknown>(method: string, path: string, options?: CallOptions) => Promise<ApiResponse<Body>>;
  /** The raw `Response`, for assertions about headers rather than bodies. */
  readonly raw: (method: string, path: string, options?: CallOptions) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

/**
 * Builds the app behind its real `fetch` entry, so tests exercise the host routing and the cross-origin
 * behaviour rather than only the router beneath them.
 *
 * `splitOrigin` puts the API on a host of its own, which is the other of the two modes a deployment can be
 * configured in.
 */
export const makeTestApi = (options?: { readonly splitOrigin?: boolean }): TestApi => {
  const split = options?.splitOrigin === true;
  const bindings = split ? SplitOriginBindingsImpl.Layer : TestBindingsImpl.Layer;
  const defaultHost = split ? "jive.test" : "localhost:5173";
  const { fetch, dispose } = makeFetchHandler(migratedLayer(bindings, FakeWebAuthnImpl.Layer));

  const raw = (method: string, path: string, call?: CallOptions): Promise<Response> =>
    fetch(new Request(`http://${call?.host ?? defaultHost}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(call?.token === undefined ? {} : { authorization: `Bearer ${call.token}` }),
        ...(call?.origin === undefined ? {} : { origin: call.origin }),
      },
      ...(call?.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    }));

  return {
    raw,
    call: async <Body>(method: string, path: string, call?: CallOptions) => {
      const response = await raw(method, path, call);
      const text = await response.text();
      return {
        status: response.status,
        body: (text.length === 0 ? undefined : JSON.parse(text)) as Body,
      };
    },
    dispose,
  };
};

/** The challenge a ceremony's options carry, which is what the next call has to send back. */
export const challengeOf = (body: unknown): string => {
  const options = (body as { readonly options?: { readonly challenge?: unknown } }).options;
  if (typeof options?.challenge !== "string") {
    throw new Error(`No challenge in ${JSON.stringify(body)}`);
  }
  return options.challenge;
};
