import { withoutRestart } from "./appUpdate/holds";
import { ignore } from "./ignore";
import { Problem } from "./problem";
import { createTimer } from "./timer";

const storageStuck = () =>
  new Problem({ why: "Your device’s secure storage didn’t respond.", recoveryAction: "Try again. If that doesn’t work, restart your device." });

export interface StorageQueue {
  /** Runs `task` once every task asked for before it has ended. A task awaits each of its storage calls before the next. */
  run<A>(task: () => Promise<A>): Promise<A>;
  /** Asks the storage for something, from within a task. */
  read<A>(ask: () => Promise<A>): Promise<A>;
  /** The same for a call that may change what is stored. */
  write<A>(ask: () => Promise<A>): Promise<A>;
}

/**
 * The device's storage, asked by one task at a time. A call that takes longer than `limitMs` fails, which ends its task
 * and the tasks waiting behind it, and the queue goes on. The call can't be taken back, so it may still happen:
 *
 * - A late read's answer is dropped. Android's store deletes a value it can't decrypt as it reads it, but it takes its
 *   calls one after another, so never after a later write.
 * - A late write could undo what is stored after it. Until it settles, every other call fails without reaching the
 *   storage, and the app doesn't restart into an update, whose code wouldn't know of it.
 */
export function createStorageQueue({ limitMs }: { readonly limitMs: number }): StorageQueue {
  let last = Promise.resolve();
  let timeouts = 0;
  let writing = false;

  async function read<A>(ask: () => Promise<A>): Promise<A> {
    if (writing) throw storageStuck();
    const timer = createTimer();
    const late = new Promise<never>((_, reject) => {
      timer.start(() => {
        timeouts++;
        reject(storageStuck());
      }, limitMs);
    });
    try {
      return await Promise.race([ask(), late]);
    } finally {
      timer.stop();
    }
  }

  return {
    run(task) {
      const timeoutsBefore = timeouts;
      const next = last.then(() => {
        if (timeouts !== timeoutsBefore) throw storageStuck();
        return task();
      });
      last = next.then(ignore, ignore);
      return next;
    },
    read,
    write: (ask) =>
      read(async () => {
        writing = true;
        try {
          return await withoutRestart("save", ask);
        } finally {
          writing = false;
        }
      }),
  };
}
