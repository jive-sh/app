import { Effect, Layer, pipe } from "effect";
import type { AppModules } from "../modules";
import { appModules } from "../modules";
import { AccountsImpl } from "../modules/accounts/impl";
import { ChallengesImpl } from "../modules/challenges/impl";
import { CryptoImpl } from "../modules/crypto/impl";
import { DatabaseImpl } from "../modules/database/impl";
import { IntegrationsImpl } from "../modules/integrations/impl";
import { KeyValueImpl } from "../modules/kv/impl";
import { ProjectsImpl } from "../modules/projects/impl";
import { SecretsImpl } from "../modules/secrets/impl";
import { SessionsImpl } from "../modules/sessions/impl";
import { NamingImpl } from "../modules/naming/impl";
import { SignInRequestsImpl } from "../modules/sign-in-requests/impl";
import { SqlDriverImpl } from "../modules/sql/impl";
import { WebAuthnImpl } from "../modules/webauthn/impl";
import { effunct } from "effective-modules";

/**
 * Every module, wired. Parameterised by the bindings layer so that the same composition serves a Worker
 * and a test against a local database — if the two differed, what the tests exercise would not be what
 * runs.
 */
export type AppServices =
  | AppModules.Accounts | AppModules.Projects | AppModules.Integrations | AppModules.Sessions
  | AppModules.Challenges | AppModules.WebAuthn | AppModules.Crypto | AppModules.Database
  | AppModules.SqlDriver | AppModules.KeyValue | AppModules.Secrets | AppModules.Bindings
  | AppModules.Naming | AppModules.SignInRequests;

export const modulesLayer = (
  bindings: Layer.Layer<AppModules.Bindings>,
  /**
   * The WebAuthn module, substitutable because it is the one service a test cannot run for real: a
   * ceremony needs an authenticator and a person to touch it. Everything else runs as deployed.
   */
  webAuthn: Layer.Layer<AppModules.WebAuthn, never, AppModules.Secrets> = WebAuthnImpl.Layer,
): Layer.Layer<AppServices, never> => pipe(
  Layer.mergeAll(
    AccountsImpl.Layer,
    ProjectsImpl.Layer,
    IntegrationsImpl.Layer,
    SessionsImpl.Layer,
    ChallengesImpl.Layer,
    SignInRequestsImpl.Layer,
    webAuthn,
  ),
  Layer.provideMerge(DatabaseImpl.Layer),
  Layer.provideMerge(Layer.mergeAll(SqlDriverImpl.Layer, KeyValueImpl.Layer, SecretsImpl.Layer, CryptoImpl.Layer, NamingImpl.Layer)),
  Layer.provideMerge(bindings),
);

/**
 * Applies the schema once per isolate, before the first request is served.
 *
 * Every statement is `if not exists`, so this is cheap and idempotent, and it means a deployment cannot
 * be running against a database nobody migrated. It belongs in the deploy instead as soon as migrations
 * stop being purely additive — a destructive change must not run itself on a cold start.
 */
export const migratedLayer = (
  bindings: Layer.Layer<AppModules.Bindings>,
  webAuthn?: Layer.Layer<AppModules.WebAuthn, never, AppModules.Secrets>,
): Layer.Layer<AppServices, never> => Layer.provideMerge(
  Layer.effectDiscard(Effect.orDie(effunct(function* () {
    yield* (yield* appModules.Database).migrate();
  })())),
  modulesLayer(bindings, webAuthn),
) as Layer.Layer<AppServices, never>;
