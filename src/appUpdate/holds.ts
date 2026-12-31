/**
 * The kinds of work a restart must not interrupt, each a fixed name in this code and never anything a person wrote: the
 * device's check-in names the ones an update waits for (`getFinishedCheck`). `save` is a change the open page asked a
 * server for or a write to the stored session that hasn't settled, and `place` the write of which page is open.
 */
export const HOLD_KINDS = ["background", "passkey", "approval", "signIn", "signOut", "addPhone", "form", "save", "place"] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

/**
 * What must not be interrupted by a restart into a new version: a request to sign in or to approve an action being read or
 * answered, a passkey prompt, a form with text in it, the app being in the background. Each takes a hold while it lasts; a
 * downloaded version waits until no hold is left. A hold outlives the component that took it, so whoever takes one must
 * be sure to see its work end.
 */
export interface Holds {
  take(kind: HoldKind): { release(): void };
  held(): boolean;
  /** The kinds that hold now, each once, in the order of `HOLD_KINDS`. */
  getHolding(): ReadonlyArray<HoldKind>;
  /** Called each time the last hold is released. */
  onFree(listener: () => void): void;
}

export function createHolds(): Holds {
  const taken = new Set<{ readonly kind: HoldKind }>();
  const listeners: Array<() => void> = [];
  return {
    take(kind) {
      const hold = { kind };
      taken.add(hold);
      return {
        release() {
          if (!taken.delete(hold) || taken.size > 0) return;
          for (const listener of listeners) listener();
        },
      };
    },
    held: () => taken.size > 0,
    getHolding() {
      const holding = new Set([...taken].map(({ kind }) => kind));
      return HOLD_KINDS.filter((kind) => holding.has(kind));
    },
    onFree: (listener) => {
      listeners.push(listener);
    },
  };
}

export const holds: Holds = createHolds();

/** Holds off a restart while `work` runs, however it ends. `work` must end: one that never settles holds for good. */
export async function withoutRestart<A>(kind: HoldKind, work: () => Promise<A>): Promise<A> {
  const hold = holds.take(kind);
  try {
    return await work();
  } finally {
    hold.release();
  }
}
