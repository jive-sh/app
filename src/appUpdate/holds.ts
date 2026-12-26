/**
 * What must not be interrupted by a restart into a new version: a sign-in request being read or approved, a passkey
 * prompt, a form with text in it, the app being in the background. Each takes a hold while it lasts; a downloaded
 * version waits until no hold is left.
 */
export interface Holds {
  take(): { release(): void };
  held(): boolean;
  /** Called each time the last hold is released. */
  onFree(listener: () => void): void;
}

export function createHolds(): Holds {
  const taken = new Set<object>();
  const listeners: Array<() => void> = [];
  return {
    take() {
      const hold = {};
      taken.add(hold);
      return {
        release() {
          if (!taken.delete(hold) || taken.size > 0) return;
          for (const listener of listeners) listener();
        },
      };
    },
    held: () => taken.size > 0,
    onFree: (listener) => {
      listeners.push(listener);
    },
  };
}

export const holds: Holds = createHolds();

/** Holds off a restart while `work` runs, however it ends. */
export async function withoutRestart<A>(work: () => Promise<A>): Promise<A> {
  const hold = holds.take();
  try {
    return await work();
  } finally {
    hold.release();
  }
}
