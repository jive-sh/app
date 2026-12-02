const RENEWAL_INTERVAL_MS = 5 * 60 * 1000;

export type Renewal = { readonly username: string; readonly sessionExpiresAt: number };
export type RenewalTrigger = "foreground" | "activity";

export function createSessionRenewal(input: {
  readonly isVisible: () => boolean;
  readonly isCurrent: (token: string) => Promise<boolean>;
  readonly request: (token: string) => Promise<Renewal | null>;
  readonly storeExpiry: (token: string, expiresAt: number) => Promise<void>;
  readonly end: (token: string) => Promise<void>;
  readonly now: () => number;
}) {
  let latest: { token: string; startedAt: number; pending?: Promise<void> };
  const opened = (token: string) => { latest = { token, startedAt: input.now() }; };

  async function renew(token: string, trigger: RenewalTrigger): Promise<void> {
    if (!input.isVisible() || !await input.isCurrent(token) || !input.isVisible()) return;
    const now = input.now();
    if (latest?.token === token) {
      if (latest.pending !== undefined) return latest.pending;
      if (trigger === "activity" && now < latest.startedAt + RENEWAL_INTERVAL_MS) return;
    }

    const pending = input.request(token).then(async (answer) => {
      if (answer === null) await input.end(token);
      else await input.storeExpiry(token, answer.sessionExpiresAt);
    });
    latest = { token, startedAt: now, pending };
    try {
      await pending;
    } catch (cause) {
      if (await input.isCurrent(token)) throw cause;
    } finally {
      if (latest.pending === pending) latest = { token, startedAt: now };
    }
  }

  return { opened, renew };
}
