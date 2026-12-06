/**
 * What the app's last finished update check ended in during this run (`finishedCheckOf`), and who is told when one
 * finishes: the device's check-in, so the server records it beside the version that ran it. The website never checks.
 */
export interface FinishedChecks {
  last(): string | undefined;
  record(outcome: string): void;
  onFinished(listener: () => void): () => void;
}

export function createFinishedChecks(): FinishedChecks {
  let last: string | undefined;
  const listeners = new Set<() => void>();
  return {
    last: () => last,
    record(outcome) {
      last = outcome;
      for (const listener of listeners) listener();
    },
    onFinished(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const finishedChecks = createFinishedChecks();
