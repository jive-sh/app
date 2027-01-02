import { api } from "@jive-sh/server-client";
import { unwrapConvexErrorData } from "./convex/errors";
import { getFunctionName, makeFunctionReference, type FunctionReturnType } from "./convex/functions";
import { Data, Effect, Option, pipe, Result, Schema } from "effect";
import { withoutRestart } from "./appUpdate/holds";
import { deviceCredentials } from "./device";
import { readCreationOptions, readRequestOptions, type CreationOptions, type RequestOptions } from "./device/passkeyOptions";
import { checkIns } from "./deviceCheckIn/checkIns";
import { ignore } from "./ignore";
import { liveData } from "./convex";
import { JIVE } from "./convex/coreServer";
import { passkeyProviderReporter } from "./passkeyProvider/reporter";
import { phoneApproval } from "./phoneApproval";
import { formatFailure, isAlreadyHere, Problem } from "./problem";
import { getSessionAccount, server, serverWithoutRenewal, sessionRenewal } from "./server";
import { endSession, forgetCachesIfSignedOut, getSessionToken, onSessionEnded, rememberSession, runForSession, sessionIsCurrent } from "./sessionState";
import { createSignUp } from "./signUp";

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

import { approvalArgumentsOf, trustArgumentsOf, type DirectSignInRequestApproval, type SignInRequestApproval } from "./signInRequest/approval";
import { SignInRequestId, type PhoneLink } from "./signInRequestLink/parse";

export type { PhoneLink, SignInRequestApproval, SignInRequestId };

const signInRequired = () =>
  new Problem({
    why: "Your session is no longer active on this device.",
    recoveryAction: "Sign in again to continue.",
  });

/** The stored session token, for a call that needs one; refuses when none is stored. */
export const signedInToken = async (): Promise<string> => Option.getOrThrowWith(await getSessionToken(), signInRequired);

/** Asks for one of the account's passkeys. No update restarts the app while the prompt is open. */
const askForPasskey = (options: RequestOptions) => withoutRestart("passkey", () => deviceCredentials.usePasskey(options));
/** Asks for a new passkey on this device, with the same hold. */
const createPasskey = (options: CreationOptions) => withoutRestart("passkey", () => deviceCredentials.createPasskey(options));

/**
 * Signs this device out on the server, which ends every session it holds and its remote approval, then forgets the session
 * here: in that order, so a sign-out the server never heard of can be tried again.
 */
export async function signOut(): Promise<void> {
  const maybeToken = await getSessionToken();
  if (Option.isNone(maybeToken)) return;
  await serverWithoutRenewal.mutation(api.sessions.signOut, { sessionToken: maybeToken.value });
  await endSession(maybeToken.value);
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
  const options = readRequestOptions((await server.action(api.linkedDevices.sessionAdminChallenge, { sessionToken })).options);
  const response = await askForPasskey(options);
  // Session admin works without notifications, so a phone that can't get a push token goes without one.
  const maybePushToken = await phoneApproval.askForPushToken().catch(() => Option.none<string>());
  if (!(await sessionIsCurrent(sessionToken))) throw signInRequired();
  await server.action(api.linkedDevices.turnOnSessionAdmin, {
    sessionToken,
    challenge: options.challenge,
    response,
    ...Option.match(maybePushToken, { onNone: () => ({}), onSome: (expoPushToken) => ({ expoPushToken }) }),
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

interface OpenedSession {
  readonly sessionToken: string;
  readonly expiresAt: number;
}

/** Keeps a session just opened here, whichever way, and tells the server which device it is on. No sign-up is sent again after it. */
async function keepSession({ sessionToken, expiresAt }: OpenedSession): Promise<void> {
  await rememberSession(sessionToken, expiresAt);
  signUp.forget();
  sessionRenewal.opened(sessionToken);
  checkIns.signedIn().catch(ignore);
  passkeyProviderReporter.checkAndReport(sessionToken).catch(ignore);
}

/** The stored session with the account an earlier launch saved for it, to show before the server has answered. */
export async function savedSession(): Promise<Option.Option<Session>> {
  const maybeToken = await getSessionToken();
  if (Option.isNone(maybeToken)) return Option.none();
  const token = maybeToken.value;
  const maybeSaved = await runForSession({
    token,
    run: () =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* liveData.resumeSession({ token });
          return yield* liveData.getSavedAnswer({ server: JIVE, query: getFunctionName(api.accounts.me), args: {} });
        }),
      ),
  });
  return pipe(
    Option.flatten(maybeSaved),
    Option.flatMap(Schema.decodeUnknownOption(Account)),
    Option.map((account) => ({ token, account })),
  );
}

/** The signed-in account and its token, if the server still accepts the session. */
export async function loadLiveSession(renewOnForeground = false): Promise<Option.Option<Session>> {
  for (;;) {
    const maybeToken = await getSessionToken();
    if (Option.isNone(maybeToken)) {
      await forgetCachesIfSignedOut();
      return Option.none();
    }
    const token = maybeToken.value;
    if (renewOnForeground) {
      await sessionRenewal.renew(token, "foreground");
      if (!(await sessionIsCurrent(token))) continue;
    }
    const maybeAccount = await getSessionAccount(token);
    if (Option.isNone(maybeAccount)) {
      await endSession(token);
      continue;
    }
    const account = maybeAccount.value;
    const maybeOpened = await runForSession({
      token,
      run: async () => {
        await Effect.runPromise(Effect.gen(() => liveData.openSession({ token, owner: account })));
        return { token, account };
      },
    });
    if (Option.isSome(maybeOpened)) return maybeOpened;
  }
}

export const loadSignedInAccount = async (): Promise<Option.Option<Account>> => Option.map(await loadLiveSession(), ({ account }) => account);

const signUp = createSignUp({
  // `CHALLENGE_MS` in @jive-sh/server's convex/auth.ts.
  challengeMs: 5 * 60 * 1000,
  async makePasskey() {
    const options = readCreationOptions((await server.action(api.auth.registrationOptions, {})).options);
    return { challenge: options.challenge, response: await createPasskey(options) };
  },
  send: async (answer) => keepSession(await server.action(api.auth.register, answer)),
});
onSessionEnded(signUp.forget);

/** Creates an account: a passkey and nothing else. Its handle is derived on the server. Trying again after no answer sends the same sign-up. */
export const createAccount = (): Promise<void> => signUp.run();

/** Asks for whatever passkey the authenticator offers for jive.sh, and keeps the session that `signInWith` opens with it. */
async function openSession(signInWith: (answer: { readonly challenge: string; readonly response: unknown }) => Promise<OpenedSession>): Promise<void> {
  const options = readRequestOptions((await server.action(api.auth.signInOptions, {})).options);
  const response = await askForPasskey(options);
  await keepSession(await signInWith({ challenge: options.challenge, response }));
}

/** Signs in with whatever passkey the authenticator offers for jive.sh; no username is asked for. */
export const signIn = (): Promise<void> => openSession((answer) => server.action(api.auth.signIn, answer));

/** Signs in, and approves the request whose own link was opened here. */
export const signInApproving = (approval: DirectSignInRequestApproval): Promise<void> =>
  openSession((answer) => server.action(api.auth.signIn, { ...answer, ...approvalArgumentsOf(approval) }));

/** Approves from the current admin device with its passkey and leaves its session in place. */
export async function approveSignInRequest(approval: SignInRequestApproval): Promise<void> {
  const { requestId } = approval;
  const sessionToken = await signedInToken();
  const options = readRequestOptions((await serverWithoutRenewal.action(api.signInRequests.approveOptions, { sessionToken, requestId })).options);
  const response = await askForPasskey(options);
  if (!(await sessionIsCurrent(sessionToken))) throw signInRequired();
  await serverWithoutRenewal.action(api.signInRequests.approve, {
    sessionToken,
    requestId,
    challenge: options.challenge,
    response,
    ...trustArgumentsOf(approval),
  });
}

/**
 * "Add a phone", on the computer: asks for one of the account's passkeys and opens a link for the phone with it
 * (`keychain:openPhoneLink`), returning what the QR code carries. The phone claims a session with it, once, within ten
 * minutes, and may then create a passkey of its own.
 */
export async function openPhoneLink(): Promise<PhoneLink & { readonly expiresAt: number }> {
  const sessionToken = await signedInToken();
  const options = readRequestOptions((await server.action(api.keychain.phoneLinkChallenge, { sessionToken })).options);
  const response = await askForPasskey(options);
  const link = await server.action(api.keychain.openPhoneLink, { sessionToken, challenge: options.challenge, response });
  return { requestId: SignInRequestId.make(link.requestId), claimSecret: link.claimSecret, expiresAt: link.expiresAt };
}

/** On the phone: claims the session the computer approved and keeps it here. */
export async function claimPhoneLink(link: PhoneLink): Promise<void> {
  const claimed = await server.action(api.signInRequests.claim, { requestId: link.requestId, claimSecret: link.claimSecret });
  if (claimed.status !== "approved") {
    throw new Problem(
      claimed.status === "pending"
        ? { why: "The phone link hasn’t been approved yet.", recoveryAction: "Finish approving on your computer and try again." }
        : { why: "This phone link expired.", recoveryAction: "Open Add a phone on your computer to generate a new link." },
    );
  }
  await keepSession(claimed);
}

/** What became of creating a passkey here: `refused` says why, as it is shown. */
export type PasskeyAdded = { readonly kind: "added" } | { readonly kind: "refused"; readonly problem: string };

type NewPasskey = Data.TaggedEnum<{
  Created: { readonly response: unknown };
  /** The account's passkey is on this device already (synced), so the options excluded it. */
  AlreadyHere: {};
}>;
const NewPasskey = Data.taggedEnum<NewPasskey>();

const createPasskeyUnlessHere = async (options: CreationOptions): Promise<NewPasskey> => {
  try {
    return NewPasskey.Created({ response: await createPasskey(options) });
  } catch (cause) {
    if (isAlreadyHere(cause)) return NewPasskey.AlreadyHere();
    throw cause;
  }
};

/** On the phone, signed in: creates a passkey here for the account, so this phone can approve sign-ins. */
export async function addPasskeyHere(): Promise<PasskeyAdded> {
  const sessionToken = await signedInToken();
  const asked = await server.action(api.auth.addPasskeyOptions, { sessionToken }).then(
    (answer) => Result.succeed(readCreationOptions(answer.options)),
    (cause: unknown) => {
      if (Option.isSome(unwrapConvexErrorData(cause))) return Result.fail(formatFailure(cause, "Couldn’t add a passkey on this phone."));
      throw cause;
    },
  );
  if (Result.isFailure(asked)) return { kind: "refused", problem: asked.failure };
  const options = asked.success;
  const passkey = await createPasskeyUnlessHere(options);
  if (passkey._tag === "Created") {
    await server.action(api.auth.addPasskey, { sessionToken, challenge: options.challenge, response: passkey.response });
  }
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
  readonly options: RequestOptions;
  readonly endsSessions: ReadonlyArray<{ readonly deviceId: string; readonly maybeName: Option.Option<string>; readonly thisDevice: boolean }>;
}

export async function askToRemovePasskey(passkeyId: string): Promise<PasskeyRemoval> {
  const asked = await server.action(api.keychain.removePasskeyChallenge, { sessionToken: await signedInToken(), passkeyId });
  const endsSessions = asked.endsSessions.map((device) => ({
    deviceId: device.deviceId,
    maybeName: Option.fromUndefinedOr(device.name),
    thisDevice: device.thisDevice,
  }));
  return { passkeyId, options: readRequestOptions(asked.options), endsSessions };
}

/** Removes the passkey once another of the account's passkeys says yes. */
export async function removePasskey(removal: PasskeyRemoval): Promise<void> {
  const response = await askForPasskey(removal.options);
  await server.action(api.keychain.removePasskey, {
    sessionToken: await signedInToken(),
    passkeyId: removal.passkeyId,
    challenge: removal.options.challenge,
    response,
  });
}

/** Adds a passkey to the account: one it already has says yes, then this device makes the new one. */
export async function addPasskey(): Promise<void> {
  const sessionToken = await signedInToken();
  const asked = readRequestOptions((await server.action(api.keychain.addPasskeyChallenge, { sessionToken })).options);
  const yes = await askForPasskey(asked);
  const authorized = await server.action(api.keychain.authorizeAddPasskey, { sessionToken, challenge: asked.challenge, response: yes });
  const options = readCreationOptions(authorized.options);
  const passkey = await createPasskeyUnlessHere(options);
  if (passkey._tag === "AlreadyHere") {
    throw new Problem({
      why: "A passkey for this account is already saved on this device.",
      recoveryAction: "Use your existing passkey, or add one on a different device.",
    });
  }
  await server.action(api.auth.addPasskey, { sessionToken, challenge: options.challenge, response: passkey.response });
}

const OrganizationRepositorySchema = Schema.Struct({ owner: Schema.String, name: Schema.String });
export type OrganizationRepository = typeof OrganizationRepositorySchema.Type;

const PublicConvexServerSchema = Schema.Struct({
  hosting: Schema.Literals(["managed", "selfHosted"]),
  url: Schema.String,
});
export type PublicConvexServer = typeof PublicConvexServerSchema.Type;

const ListedOrganizationSchema = pipe(
  Schema.Struct({
    name: Schema.String,
    codeRepositories: Schema.Array(OrganizationRepositorySchema),
    convexServer: Schema.optionalKey(PublicConvexServerSchema),
    maybeAwaitingFirstDeploy: Schema.OptionFromOptionalKey(Schema.Boolean),
    maybeDeployingRepository: Schema.OptionFromOptionalKey(OrganizationRepositorySchema),
  }),
  Schema.encodeKeys({
    maybeAwaitingFirstDeploy: "awaitingFirstDeploy",
    maybeDeployingRepository: "deployingRepository",
  }),
);
const ListedOrganizationsSchema = Schema.Array(ListedOrganizationSchema);

export type ListedOrganization = typeof ListedOrganizationSchema.Encoded;

export type Organization = Omit<ListedOrganization, "awaitingFirstDeploy" | "deployingRepository"> & {
  readonly awaitingFirstDeploy: boolean;
  readonly maybeDeployingRepository: Option.Option<OrganizationRepository>;
};

/** Organizations the signed-in account belongs to (`organizations:list`), including `0.74.0+` pre-deploy fields. */
export const organizationsListQuery = api.organizations.list;

const decodeListedOrganizations = Schema.decodeUnknownResult(ListedOrganizationsSchema);

export const decodeOrganizations = (answer: ReadonlyArray<ListedOrganization>): Result.Result<ReadonlyArray<Organization>, Error> =>
  Result.map(decodeListedOrganizations(answer), (listed) =>
    listed.map(({ maybeAwaitingFirstDeploy, maybeDeployingRepository, ...rest }) => ({
      ...rest,
      awaitingFirstDeploy: Option.getOrElse(maybeAwaitingFirstDeploy, () => false),
      maybeDeployingRepository,
    })),
  );

/**
 * What creating an organization asks for its Convex server: `managed`, a server Jive creates in its own Convex team, or
 * `selfHosted`, the person's own server at `url`, deployed to with `adminKey`.
 */
export type ConvexServerChoice = { readonly hosting: "managed" } | { readonly hosting: "selfHosted"; readonly url: string; readonly adminKey: string };

/** Repository identity required by `@jive-sh/server@0.74.0` when creating an organization. */
export interface DeployingRepositoryInput {
  readonly owner: string;
  readonly name: string;
  readonly immutableId: string;
  readonly ownerImmutableId: string;
}

export type CreatedOrganization = Schema.Struct<{
  readonly name: typeof Schema.String;
  readonly convexServer: typeof PublicConvexServerSchema;
  readonly repository: Schema.optionalKey<typeof OrganizationRepositorySchema>;
  readonly awaitingFirstDeploy: Schema.optionalKey<typeof Schema.Boolean>;
  readonly starterCommitSha: Schema.optionalKey<typeof Schema.String>;
}>["Encoded"];

type CreateOrganizationArgs = Schema.Struct<{
  readonly sessionToken: typeof Schema.String;
  readonly name: typeof Schema.String;
  readonly convexServer: Schema.Union<
    readonly [
      Schema.Struct<{ readonly hosting: Schema.Literal<"managed"> }>,
      Schema.Struct<{ readonly hosting: Schema.Literal<"selfHosted">; readonly url: typeof Schema.String; readonly adminKey: typeof Schema.String }>,
    ]
  >;
  readonly repository: Schema.optionalKey<
    Schema.Struct<{
      readonly owner: typeof Schema.String;
      readonly name: typeof Schema.String;
      readonly immutableId: typeof Schema.String;
      readonly ownerImmutableId: typeof Schema.String;
    }>
  >;
  readonly pendingConnectionId: Schema.optionalKey<typeof Schema.String>;
}>["Encoded"];

const createOrganizationAction = makeFunctionReference<"action", CreateOrganizationArgs, CreatedOrganization>("organizations:create");

/** Creates an organization and its Convex server (`organizations:create`). */
export async function createOrganization(input: {
  readonly name: string;
  readonly convexServer: ConvexServerChoice;
  readonly maybeRepository: Option.Option<DeployingRepositoryInput>;
  readonly maybePendingConnectionId: Option.Option<string>;
}): Promise<CreatedOrganization> {
  return await server.action(createOrganizationAction, {
    sessionToken: await signedInToken(),
    name: input.name,
    convexServer: input.convexServer,
    ...Option.match(input.maybeRepository, { onNone: () => ({}), onSome: (repository) => ({ repository }) }),
    ...Option.match(input.maybePendingConnectionId, { onNone: () => ({}), onSome: (pendingConnectionId) => ({ pendingConnectionId }) }),
  });
}

/** Removes a self-hosted organization owned by the signed-in account (`organizations:remove`). */
export async function removeOrganization(name: string): Promise<void> {
  await server.mutation(api.organizations.remove, { sessionToken: await signedInToken(), name });
}

/** What each managed organization the account owns used this calendar month (UTC), as its deployment reports it (`organizations:usage`). */
export async function loadUsage() {
  return await server.action(api.organizations.usage, { sessionToken: await signedInToken() });
}

export type OrganizationUsage = Awaited<ReturnType<typeof loadUsage>>[number]["usage"];
