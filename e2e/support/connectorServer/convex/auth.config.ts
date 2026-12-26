import { Option } from "effect";

/** A setting the test gave this deployment. */
const settingOf = (name: "JIVE_JWKS_URL" | "ACCEPTED_AUDIENCE"): string =>
  Option.getOrThrowWith(Option.fromUndefinedOr(process.env[name]), () => new Error(name + " isn't set"));

/**
 * An organization's own server as `organizationServer.test.ts` stands one up: it trusts access tokens through
 * `customJwt` with the values @jive-sh/server's README gives an organization's `auth.config.ts`, except that the key
 * set is the test's own, so the test signs tokens in place of @jive-sh/server.
 */
export default {
  providers: [
    {
      type: "customJwt",
      issuer: "https://api.jive.sh",
      jwks: settingOf("JIVE_JWKS_URL"),
      algorithm: "ES256",
      applicationID: settingOf("ACCEPTED_AUDIENCE"),
    },
  ],
};
