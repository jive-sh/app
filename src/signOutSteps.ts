const WAIT_AT_MOST_MS = 5_000;

/**
 * Signing out, in the order that leaves nothing behind: this phone stops receiving the account's requests (a push token
 * registered to one account is refused to the next), the server ends the session, and only then is it forgotten here. An
 * approval that can't be turned off, or takes too long, never keeps the person signed in; a session the server didn't end
 * is kept, so the sign-out can be tried again.
 */
export async function signOutSteps(steps: {
  readonly turnOffApproval: (() => Promise<void>) | undefined;
  readonly endSession: () => Promise<void>;
  readonly forget: () => Promise<void>;
  readonly waitAtMostMs?: number;
}): Promise<void> {
  if (steps.turnOffApproval !== undefined) {
    const turnedOff = steps.turnOffApproval().catch(() => undefined);
    await Promise.race([turnedOff, new Promise<void>((resolve) => setTimeout(resolve, steps.waitAtMostMs ?? WAIT_AT_MOST_MS))]);
  }
  await steps.endSession();
  await steps.forget();
}
