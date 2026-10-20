import type { EffectGen } from "effective-modules";

/**
 * Derives a readable name from an account's identifier.
 *
 * Registration creates a passkey and nothing else — there is no form to fill in — so an account's handle has
 * to come from somewhere. It is derived from the account id, which means it is stable, needs no input, and
 * never has to be reconciled with a second stored copy.
 */
export interface INaming {
  /**
   * A handle like `swift-amber-cathedral`, derived from the account id. Deterministic: the same id always
   * gives the same name.
   */
  usernameFor(accountId: string): EffectGen<string, never>;
}
