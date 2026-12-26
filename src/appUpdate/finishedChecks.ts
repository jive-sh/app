import { Option } from "effect";

/**
 * What the app's last finished update check ended in during this run (`getFinishedCheck`), and who is told when one
 * finishes: the device's check-in, so the server records it beside the version that ran it. The website never checks.
 */
export interface FinishedChecks {
  /** None until one finishes. */
  getLast(): Option.Option<string>;
  record(outcome: string): void;
  onFinished(listener: () => void): () => void;
}

export function createFinishedChecks(): FinishedChecks {
  let maybeLast = Option.none<string>();
  const listeners = new Set<() => void>();
  return {
    getLast: () => maybeLast,
    record(outcome) {
      maybeLast = Option.some(outcome);
      for (const listener of listeners) listener();
    },
    onFinished(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const finishedChecks = createFinishedChecks();
