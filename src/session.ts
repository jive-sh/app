import { api } from "@jive-sh/server-client";
import { ConvexError, getFunctionName, type FunctionReturnType } from "./convex/functions";
import { Effect, Option, pipe, Schema } from "effect";
import { withoutRestart } from "./appUpdate/holds";
import { deviceCredentials } from "./device";
import { checkIns } from "./deviceCheckIn/checkIns";
import { liveData } from "./convex";
import { JIVE } from "./convex/coreServer";
import { passkeyProviderReporter } from "./passkeyProvider/reporter";
import { phoneApproval } from "./phoneApproval";
import { failureOf, isAlreadyHere, Problem } from "./problem";
import { server, serverWithoutRenewal, sessionRenewal, validateSessionAccount } from "./server";
import { endSession, forgetCachesIfSignedOut, readSessionToken, rememberSession, sessionIsCurrent, withCurrentSession } from "./sessionState";

/**
 * The page's side of signing in, against @jive-sh/server (`server.ts`). Where the session token is kept and how a passkey is asked for differ by
 * platform (`device/`); the calls are the same on the website and in the app.
 */

export { server };

const Account = Schema.Struct({
  username: Schema.String,
  createdAt: Schema.Number,
  passkeys: Schema.Array(Schema.Struct({ credentialId: Schema.String, createdAt: Schema.Number })),
});
export type Account = typeof Account.Type;

export interface Session {
  readonly token: string;
  readonly account: Account;
}

import { approvalArgumentsOf, type DirectSignInRequestApproval, type SignInRequestApproval } from "./signInRequest/approval";
import type { PhoneLink, SignInRequestId } from "./signInRequestLink/parse";

export type { PhoneLink, SignInRequestApproval, SignInRequestId };

export const storedToken = readSessionToken;

/** The stored session token, for a call that needs one; refuses when none is stored. */
export async function signedInToken(): Promise<string> {
  const token = await storedToken();
  if (token === undefined) throw new Problem("Sign in");
  return token;
}

/**
 * Signs this device out on the server, which ends every session it holds and its remote approval, then forgets the session
 * here: in that order, so a sign-out the server never heard of can be tried again.
 */
export async function signOut(): Promise<void> {
  const token = await storedToken();
  if (token === undefined) return;
  await serverWithoutRenewal.mutation(api.sessions.signOut, { sessionToken: token });
  await endSession(token);
}

/** Signs another device out: every session it holds ends, and it gets no more requests. */
export async function signOutDevice(deviceId: string): Promise<void> {
  await server.mutation(api.linkedDevices.signOut, { sessionToken: await signedInToken(), deviceId });
}

/** Removes the other device and its sessions from the account. */
export async function forgetDevice(deviceId: string): Promise<void> {
  await server.mutation(api.linkedDevices.forget, { sessionToken: await signedInToken(), deviceId });
}

export async function turnOnSessionAdmin(): Promise<void> {
  await checkIns.settled();
  const sessionToken = await signedInToken();
  const { options } = await server.action(api.linkedDevices.sessionAdminChallenge, { sessionToken });
  const response = await withoutRestart(() => deviceCredentials.usePasskey(options));
  const expoPushToken = await phoneApproval.requestPushToken().catch(() => undefined);
  if (!await sessionIsCurrent(sessionToken)) throw new Problem("Sign in");
  await server.action(api.linkedDevices.turnOnSessionAdmin, {
    sessionToken, challenge: options.challenge, response, ...(expoPushToken === undefined ? {} : { expoPushToken }),
  });
}

export async function turnOffSessionAdmin(deviceId: string): Promise<void> {
  await server.mutation(api.linkedDevices.turnOffSessionAdmin, { sessionToken: await signedInToken(), deviceId });
}

/** Refuses a program's request: it can't be approved any more, and the program is told. */
export async function refuseSignInRequest(requestId: SignInRequestId): Promise<void> {
  await server.mutation(api.signInRequests.refuse, { sessionToken: await signedInToken(), requestId });
}

/** Sets what the account is shown as, and answers it as the server stored it. */
export async function setUsername(username: string): Promise<string> {
  return (await server.mutation(api.accounts.setUsername, { sessionToken: await signedInToken(), username })).username;
}

/** Keeps a session just opened here, and tells the server which device it is on. */
async function keepSession({ sessionToken, expiresAt }: { sessionToken: string; expiresAt: number }): Promise<void> {
  await rememberSession(sessionToken, expiresAt);
  sessionRenewal.opened(sessionToken);
  void checkIns.signedIn();
  void passkeyProviderReporter.checkAndReport(sessionToken);
}

/** The stored session with the account an earlier launch saved for it, to show before the server has answered. */
export async function savedSession(): Promise<Option.Option<Session>> {
  const maybeToken = Option.fromUndefinedOr(await storedToken());
  if (Option.isNone(maybeToken)) return Option.none();
  const token = maybeToken.value;
  const maybeSaved = await withCurrentSession({
    token,
    run: () => Effect.runPromise(Effect.gen(function* () {
      yield* liveData.resumeSession({ token });
      return yield* liveData.getSavedAnswer({ server: JIVE, query: getFunctionName(api.accounts.me), args: {} });
    })),
  });
  return pipe(
    Option.flatten(Option.fromUndefinedOr(maybeSaved)),
    Option.flatMap(Schema.decodeUnknownOption(Account)),
    Option.map((account) => ({ token, account })),
  );
}

/** The signed-in account and its token, if the server still accepts the session. */
export async function loadSession(renewOnForeground = false): Promise<Session | undefined> {
  for (;;) {
    const token = await storedToken();
    if (token === undefined) {
      await forgetCachesIfSignedOut();
      return undefined;
    }
    if (renewOnForeground) {
      await sessionRenewal.renew(token, "foreground");
      if (!await sessionIsCurrent(token)) continue;
    }
    const account = await validateSessionAccount(token);
    if (account === null) {
      await endSession(token);
      continue;
    }
    const maybeOpened = Option.fromUndefinedOr(await withCurrentSession({
      token,
      run: async () => {
        await Effect.runPromise(Effect.gen(() => liveData.openSession({ token, owner: account })));
        return { token, account };
      },
    }));
    if (Option.isSome(maybeOpened)) return maybeOpened.value;
  }
}

export const loadAccount = async (): Promise<Account | undefined> => (await loadSession())?.account;

/** Creates an account: a passkey and nothing else. Its handle is derived on the server. */
export async function createAccount(): Promise<void> {
  const { options } = await server.action(api.auth.registrationOptions, {});
  const response = await withoutRestart(() => deviceCredentials.createPasskey(options));
  const opened = await server.action(api.auth.register, { challenge: options.challenge, response });
  await keepSession(opened);
}

/** Signs in with whatever passkey the authenticator offers for jive.sh; no username is asked for. */
export async function signIn(approval?: DirectSignInRequestApproval): Promise<void> {
  const { options } = await server.action(api.auth.signInOptions, {});
  const response = await withoutRestart(() => deviceCredentials.usePasskey(options));
  const opened = await server.action(api.auth.signIn, { challenge: options.challenge, response, ...approvalArgumentsOf(approval) });
  await keepSession(opened);
}

/** Approves from the current admin device with its passkey and leaves its session in place. */
export async function approveSignInRequest({ requestId, trustedMachineName }: SignInRequestApproval): Promise<void> {
  const sessionToken = await signedInToken();
  const { options } = await serverWithoutRenewal.action(api.signInRequests.approveOptions, { sessionToken, requestId });
  const response = await withoutRestart(() => deviceCredentials.usePasskey(options));
  if (!await sessionIsCurrent(sessionToken)) throw new Problem("Sign in");
  await serverWithoutRenewal.action(api.signInRequests.approve, {
    sessionToken, requestId, challenge: options.challenge, response, ...(trustedMachineName === undefined ? {} : { trustedMachineName }),
  });
}

/**
 * "Add a phone", on the computer: asks for one of the account's passkeys and opens a link for the phone with it
 * (`keychain:openPhoneLink`), returning what the QR code carries. The phone claims a session with it, once, within ten
 * minutes, and may then create a passkey of its own.
 */
export async function openPhoneLink(): Promise<PhoneLink & { readonly expiresAt: number }> {
  const sessionToken = await signedInToken();
  const { options } = await server.action(api.keychain.phoneLinkChallenge, { sessionToken });
  const response = await withoutRestart(() => deviceCredentials.usePasskey(options));
  const link = await server.action(api.keychain.openPhoneLink, { sessionToken, challenge: options.challenge, response });
  return { requestId: link.requestId as SignInRequestId, claimSecret: link.claimSecret, expiresAt: link.expiresAt };
}

/** On the phone: claims the session the computer approved and keeps it here. */
export async function claimPhoneLink(link: PhoneLink): Promise<void> {
  const claimed = await server.action(api.signInRequests.claim, { requestId: link.requestId, claimSecret: link.claimSecret });
  if (claimed.status !== "approved") {
    throw new Problem(claimed.status === "pending" ? "Not approved yet" : "Expired");
  }
  await keepSession(claimed);
}

/** What became of creating a passkey here: `refused` says why, as it is shown. */
export type PasskeyAdded = { readonly kind: "added" } | { readonly kind: "refused"; readonly problem: string };

/** On the phone, signed in: creates a passkey here for the account, so this phone can approve sign-ins. */
export async function addPasskeyHere(): Promise<PasskeyAdded> {
  const sessionToken = await signedInToken();
  let options;
  try {
    ({ options } = await server.action(api.auth.addPasskeyOptions, { sessionToken }));
  } catch (cause) {
    if (cause instanceof ConvexError) return { kind: "refused", problem: failureOf(cause) };
    throw cause;
  }
  let response: unknown;
  try {
    response = await withoutRestart(() => deviceCredentials.createPasskey(options));
  } catch (cause) {
    // The account's passkey is already on this phone (synced), so the options excluded it: nothing to add.
    if (isAlreadyHere(cause)) return { kind: "added" };
    throw cause;
  }
  await server.action(api.auth.addPasskey, { sessionToken, challenge: options.challenge, response });
  return { kind: "added" };
}

export type Device = FunctionReturnType<typeof api.linkedDevices.list>["devices"][number];
export type HistoryEntry = FunctionReturnType<typeof api.linkedDevices.history>[number];

/** Gives the device a name; a blank one goes back to the name it reports. */
export async function renameDevice(input: { readonly deviceId: string; readonly name: string }): Promise<void> {
  await server.mutation(api.linkedDevices.rename, { sessionToken: await signedInToken(), ...input });
}

/** Trusts the computer under `nickname`: a label on its later sign-in requests, which still ask for the passkey. */
export async function trustDevice(input: { readonly deviceId: string; readonly nickname: string }): Promise<void> {
  await server.mutation(api.linkedDevices.trust, { sessionToken: await signedInToken(), ...input });
}

export async function untrustDevice(deviceId: string): Promise<void> {
  await server.mutation(api.linkedDevices.untrust, { sessionToken: await signedInToken(), deviceId });
}

export type Passkey = FunctionReturnType<typeof api.keychain.list>["passkeys"][number];

/** Names a passkey; a blank name leaves it without one. */
export async function renamePasskey(input: { readonly passkeyId: string; readonly name: string }): Promise<void> {
  await server.mutation(api.keychain.renamePasskey, { sessionToken: await signedInToken(), ...input });
}

/** What removing a passkey takes: the devices it signs out, and the challenge another of the account's passkeys answers. */
export interface PasskeyRemoval {
  readonly passkeyId: string;
  readonly options: { readonly challenge: string };
  readonly endsSessions: ReadonlyArray<{ readonly deviceId: string; readonly name?: string; readonly thisDevice: boolean }>;
}

export async function askToRemovePasskey(passkeyId: string): Promise<PasskeyRemoval> {
  const { options, endsSessions } = await server.action(api.keychain.removePasskeyChallenge, { sessionToken: await signedInToken(), passkeyId });
  return { passkeyId, options, endsSessions };
}

/** Removes the passkey once another of the account's passkeys says yes. */
export async function removePasskey(removal: PasskeyRemoval): Promise<void> {
  const response = await withoutRestart(() => deviceCredentials.usePasskey(removal.options));
  await server.action(api.keychain.removePasskey, { sessionToken: await signedInToken(), passkeyId: removal.passkeyId, challenge: removal.options.challenge, response });
}

/** Adds a passkey to the account: one it already has says yes, then this device makes the new one. */
export async function addPasskey(): Promise<void> {
  const sessionToken = await signedInToken();
  const asked = await server.action(api.keychain.addPasskeyChallenge, { sessionToken });
  const yes = await withoutRestart(() => deviceCredentials.usePasskey(asked.options));
  const { options } = await server.action(api.keychain.authorizeAddPasskey, { sessionToken, challenge: asked.options.challenge, response: yes });
  let response: unknown;
  try {
    response = await withoutRestart(() => deviceCredentials.createPasskey(options));
  } catch (cause) {
    if (isAlreadyHere(cause)) throw new Problem("Already on this device");
    throw cause;
  }
  await server.action(api.auth.addPasskey, { sessionToken, challenge: options.challenge, response });
}

export type Organization = FunctionReturnType<typeof api.organizations.list>[number];

/**
 * What creating an organization asks for its Convex server: `managed`, a server Jive creates in its own Convex team, or
 * `selfHosted`, the person's own server at `url`, deployed to with `adminKey`.
 */
export type ConvexServerChoice =
  | { readonly hosting: "managed" }
  | { readonly hosting: "selfHosted"; readonly url: string; readonly adminKey: string };

/** Creates an organization and its Convex server (`organizations:create`). */
export async function createOrganization(input: { readonly name: string; readonly convexServer: ConvexServerChoice }) {
  return await server.action(api.organizations.create, { sessionToken: await signedInToken(), name: input.name, convexServer: input.convexServer });
}

/** What each managed organization the account owns used this calendar month (UTC), as its deployment reports it (`organizations:usage`). */
export async function loadUsage() {
  return await server.action(api.organizations.usage, { sessionToken: await signedInToken() });
}

export type OrganizationUsage = Awaited<ReturnType<typeof loadUsage>>[number]["usage"];
