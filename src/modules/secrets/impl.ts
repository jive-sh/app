import { Effect } from "effect";
import { implementing, type EffectGen } from "effective-modules";
import { appModules } from "../index";
import type { ConnectionKey, IOrigins, ISecrets, IWebAuthnConfig } from "./interface";
import { MissingSecret } from "./interface";

/**
 * Secrets as the deployment configured them. Every read validates: a malformed key has to stop the
 * deployment at its first use, not produce ciphertext nobody can open.
 */
export class SecretsImpl extends implementing(appModules.Secrets).uses(appModules.Bindings) implements ISecrets {
  *connectionKey(): EffectGen<ConnectionKey, MissingSecret> {
    const { CONNECTION_KEY } = yield* this.dependencies.Bindings.env();
    const separator = (CONNECTION_KEY ?? "").indexOf(":");
    if (separator <= 0) {
      return yield* Effect.fail(new MissingSecret({ name: "CONNECTION_KEY (expected <version>:<base64 key>)" }));
    }
    const version = Number(CONNECTION_KEY.slice(0, separator));
    const key = yield* Effect.try({
      try: () => Uint8Array.from(atob(CONNECTION_KEY.slice(separator + 1)), (char) => char.charCodeAt(0)),
      catch: () => new MissingSecret({ name: "CONNECTION_KEY (key is not valid base64)" }),
    });
    if (!Number.isInteger(version) || version < 1 || key.byteLength !== 32) {
      return yield* Effect.fail(new MissingSecret({ name: "CONNECTION_KEY (expected a version from 1 and a 32-byte key)" }));
    }
    return { version, key };
  }

  *webAuthn(): EffectGen<IWebAuthnConfig, MissingSecret> {
    const { website, websiteOrigin } = yield* this.origins();
    return {
      // The relying party is the host without its port: a port is part of an origin but not of a domain, and
      // WebAuthn binds a credential to the domain.
      relyingPartyId: website.split(":")[0] as string,
      relyingPartyName: "Jive",
      allowedOrigins: [websiteOrigin],
    };
  }

  *origins(): EffectGen<IOrigins, MissingSecret> {
    const { WEBSITE_DOMAIN, API_DOMAIN } = yield* this.dependencies.Bindings.env();
    if (!WEBSITE_DOMAIN || !API_DOMAIN) {
      return yield* Effect.fail(new MissingSecret({ name: "WEBSITE_DOMAIN and API_DOMAIN" }));
    }
    return {
      website: WEBSITE_DOMAIN,
      api: API_DOMAIN,
      websiteOrigin: originOf(WEBSITE_DOMAIN),
      sameOrigin: WEBSITE_DOMAIN === API_DOMAIN,
    };
  }
}

/**
 * The origin a host is reached at. Only a local host is served without TLS, and browsers treat
 * `http://localhost` as a secure context — which is why passkeys work there and nowhere else over http.
 */
const originOf = (host: string): string =>
  host === "localhost" || host.startsWith("localhost:") || host.startsWith("127.0.0.1")
    ? `http://${host}`
    : `https://${host}`;
