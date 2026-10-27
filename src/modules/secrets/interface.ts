import { Data } from "effect";
import type { EffectGen } from "effective-modules";

/**
 * The deployment's configured secrets and the few settings that differ per environment. Reading one
 * fails rather than defaulting: a missing signing key must stop the deployment, not silently produce
 * tokens nobody can verify.
 */

export class MissingSecret extends Data.TaggedError("MissingSecret")<{
  readonly name: string;
}> {}

/** An AES-256-GCM key, with the version that selects it, so a key can be rotated without a migration. */
export interface ConnectionKey {
  readonly version: number;
  readonly key: Uint8Array;
}

export interface IWebAuthnConfig {
  /**
   * The WebAuthn relying party id: the registrable domain a passkey is bound to. A credential created under
   * one is unusable under another, so this differs per environment and cannot be derived from the request.
   *
   * Derived from the website host rather than configured separately: it is the domain of the page that runs
   * the ceremony, so two settings could only ever disagree.
   */
  readonly relyingPartyId: string;
  readonly relyingPartyName: string;
  /** Origins a ceremony may be completed from, which for a deployment is its own website origin. */
  readonly allowedOrigins: ReadonlyArray<string>;
}

/** Where this deployment serves its two faces, and whether they are the same origin. */
export interface IOrigins {
  readonly website: string;
  readonly api: string;
  /** The website's origin, scheme included: where a link to one of its pages points. */
  readonly websiteOrigin: string;
  /** True when one origin serves both, which is when no cross-origin answer is needed. */
  readonly sameOrigin: boolean;
}

export interface ISecrets {
  /** Key the connection payloads are sealed with, plus the version recorded on each row. */
  connectionKey(): EffectGen<ConnectionKey, MissingSecret>;
  webAuthn(): EffectGen<IWebAuthnConfig, MissingSecret>;
  origins(): EffectGen<IOrigins, MissingSecret>;
}
