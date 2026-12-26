import { Option, pipe } from "effect";

const RENEWAL_INTERVAL_MS = 5 * 60 * 1000;

export type Renewal = { readonly username: string; readonly sessionExpiresAt: number };
export type RenewalTrigger = "foreground" | "activity";

interface Attempt {
  readonly token: string;
  readonly startedAt: number;
  /** The request, until it is answered. */
  readonly maybePending: Option.Option<Promise<void>>;
}

export function createSessionRenewal(input: {
  readonly isVisible: () => boolean;
  readonly isCurrent: (token: string) => Promise<boolean>;
  /** None when the server has no such session any more. */
  readonly requestRenewal: (token: string) => Promise<Option.Option<Renewal>>;
  readonly storeExpiry: (token: string, expiresAt: number) => Promise<void>;
  readonly end: (token: string) => Promise<void>;
  readonly now: () => number;
}) {
  let maybeLatest = Option.none<Attempt>();
  const opened = (token: string) => {
    maybeLatest = Option.some({ token, startedAt: input.now(), maybePending: Option.none() });
  };

  async function renew(token: string, trigger: RenewalTrigger): Promise<void> {
    if (!input.isVisible() || !(await input.isCurrent(token)) || !input.isVisible()) return;
    const now = input.now();
    const maybeEarlier = Option.filter(maybeLatest, (attempt) => attempt.token === token);
    if (Option.isSome(maybeEarlier)) {
      const { startedAt, maybePending } = maybeEarlier.value;
      if (Option.isSome(maybePending)) return maybePending.value;
      if (trigger === "activity" && now < startedAt + RENEWAL_INTERVAL_MS) return;
    }

    const pending = input.requestRenewal(token).then(
      Option.match({
        onNone: () => input.end(token),
        onSome: ({ sessionExpiresAt }) => input.storeExpiry(token, sessionExpiresAt),
      }),
    );
    maybeLatest = Option.some({ token, startedAt: now, maybePending: Option.some(pending) });
    try {
      await pending;
    } catch (cause) {
      if (await input.isCurrent(token)) throw cause;
    } finally {
      const isLatest = pipe(
        maybeLatest,
        Option.flatMap(({ maybePending }) => maybePending),
        Option.exists((latest) => latest === pending),
      );
      if (isLatest) maybeLatest = Option.some({ token, startedAt: now, maybePending: Option.none() });
    }
  }

  return { opened, renew };
}
