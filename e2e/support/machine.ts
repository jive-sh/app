import { Effect, Schema } from "effect";

/**
 * A machine as `jive-daemon` presents it to `@jive-sh/server`: an ECDSA P-256 key whose public half names the machine,
 * signing the server's open and claim messages with SHA-256 (raw `r‖s`, base64url). The message formats are the
 * server's (`convex/model/machineKeys.ts`, `openMessage` and `claimMessage`); a change there fails these tests.
 */
export interface MachineKey {
  readonly publicKey: string;
  readonly sign: (message: string) => Effect.Effect<string>;
}

const base64UrlOf = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString("base64url");

export const createMachineKey = Effect.fn(function* () {
  const pair = yield* Effect.promise(() => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]));
  const publicKey = base64UrlOf(yield* Effect.promise(() => crypto.subtle.exportKey("raw", pair.publicKey)));
  return {
    publicKey,
    sign: (message: string) =>
      Effect.map(
        Effect.promise(() => crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(message))),
        base64UrlOf,
      ),
  } satisfies MachineKey;
});

/** The address the opened requests claim to come from, in the documentation range (RFC 5737), as Convex's edge forwards it. */
export const MACHINE_IP_ADDRESS = "203.0.113.7";

export interface MachineSignInRequest {
  readonly requestId: string;
  readonly claimSecret: string;
  readonly loginUrl: string;
}

/**
 * Opens a sign-in request at `POST /sign-in-requests` the way `jive-daemon` does, for the account `previousSessionToken`
 * belongs to (so the request shows how that account knows the machine), on behalf of one program chain, named by its
 * executables with the direct caller last.
 */
export const openMachineSignInRequest = Effect.fn(function* (input: {
  readonly siteUrl: string;
  readonly key: MachineKey;
  readonly osName: string;
  readonly previousSessionToken: string;
  readonly executableNames: ReadonlyArray<string>;
}) {
  const signedAt = Date.now();
  const signature = yield* input.key.sign(`jive-sign-in-open\n${input.key.publicKey}\n${signedAt}`);
  const response = yield* Effect.promise(() =>
    fetch(`${input.siteUrl}/sign-in-requests`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": MACHINE_IP_ADDRESS },
      body: JSON.stringify({
        previousSessionToken: input.previousSessionToken,
        machine: { publicKey: input.key.publicKey, osName: input.osName, keyStorage: "file" },
        signedAt,
        signature,
        // The server never shows `programs`, which older daemons filled from command lines, but still requires the field.
        callers: [{ programs: [], executableNames: input.executableNames }],
      }),
    }),
  );
  const body: unknown = yield* Effect.promise(() => response.json());
  const opened = yield* Effect.mapError(decodeOpened(body), () => `POST /sign-in-requests answered ${response.status}: ${JSON.stringify(body)}`);
  return opened.request satisfies MachineSignInRequest;
});

const decodeOpened = Schema.decodeUnknownEffect(
  Schema.Struct({
    status: Schema.Literal("opened"),
    request: Schema.Struct({ requestId: Schema.String, claimSecret: Schema.String, loginUrl: Schema.String }),
  }),
);

/** The claim signature only the machine that opened the request can make. */
export const claimSignatureOf = (input: { readonly key: MachineKey; readonly requestId: string }) => input.key.sign(`jive-sign-in-claim\n${input.requestId}`);
