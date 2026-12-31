import { api } from "@jive-sh/server-client";
import { Option, Schema } from "effect";
import { coreCalls } from "./convex/coreServer";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "./convex/functions";
import type { MutationOptions } from "./convex/oneTimeCalls";
import { isVisible } from "./foreground";
import { isSessionEnded, isSessionEndedReason } from "./problem";
import { createSessionRenewal } from "./sessionRenewal";
import { endSession, sessionIsCurrent, writeSessionExpiry } from "./sessionState";

export const sessionRenewal = createSessionRenewal({
  isVisible,
  isCurrent: sessionIsCurrent,
  requestRenewal: async (sessionToken) => Option.fromNullOr(await coreCalls.mutation(api.sessions.renew, { sessionToken }, { skipQueue: true })),
  storeExpiry: writeSessionExpiry,
  end: endSession,
  now: Date.now,
});

const ignore = () => {};

export function recordSessionActivity(token: string): void {
  sessionRenewal.renew(token, "activity").catch(ignore);
}

/** The session a call names, whichever function it is for. */
const CallOfSession = Schema.Struct({ sessionToken: Schema.String });
const getSessionTokenOf = (args: unknown): Option.Option<string> =>
  Option.map(Schema.decodeUnknownOption(CallOfSession)(args), ({ sessionToken }) => sessionToken);

/** An answer that turns the call down in place of an error. */
const Refusal = Schema.Struct({ status: Schema.Literal("refused"), reason: Schema.Unknown });
const saysSessionEnded = (answer: unknown): boolean => Option.exists(Schema.decodeUnknownOption(Refusal)(answer), ({ reason }) => isSessionEndedReason(reason));

/** Every authenticated function shares the same session boundary, including mutations and actions. */
async function observe<A>({
  args,
  renewOnActivity,
  call,
}: {
  readonly args: unknown;
  readonly renewOnActivity: boolean;
  readonly call: () => Promise<A>;
}): Promise<A> {
  const maybeToken = getSessionTokenOf(args);
  const endIf = async (ended: boolean) => {
    if (ended && Option.isSome(maybeToken)) await endSession(maybeToken.value);
  };
  if (renewOnActivity && Option.isSome(maybeToken)) recordSessionActivity(maybeToken.value);
  try {
    const answer = await call();
    await endIf(saysSessionEnded(answer));
    return answer;
  } catch (cause) {
    await endIf(isSessionEnded(cause));
    throw cause;
  }
}

const QUEUED: MutationOptions = { skipQueue: false };

const observedServer = (renewOnActivity: boolean) => ({
  mutation: <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
    options: MutationOptions = QUEUED,
  ): Promise<FunctionReturnType<Mutation>> => observe({ args, renewOnActivity, call: () => coreCalls.mutation(mutation, args, options) }),
  action: <Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Promise<FunctionReturnType<Action>> =>
    observe({ args, renewOnActivity, call: () => coreCalls.action(action, args) }),
});

/** The session's account, and none when the server has no such session. It asks for a fresh answer even while the account's subscription reconnects. */
export const getSessionAccount = async (sessionToken: string) => {
  const args = { sessionToken };
  return Option.fromNullOr(await observe({ args, renewOnActivity: false, call: () => coreCalls.query(api.accounts.me, args) }));
};

/** The organizations of the session's account, asked once. */
export const getOrganizations = async (sessionToken: string) => {
  const args = { sessionToken };
  return await observe({ args, renewOnActivity: false, call: () => coreCalls.query(api.organizations.list, args) });
};

/** The session's account's role in an organization, asked afresh. Refuses an account that isn't one of its users. */
export const getOrganizationRole = async ({ sessionToken, organization }: { readonly sessionToken: string; readonly organization: string }) => {
  const args = { sessionToken, name: organization };
  return (await observe({ args, renewOnActivity: false, call: () => coreCalls.query(api.organizationMemberships.list, args) })).role;
};

export const server = observedServer(true);
/** Actions used by polls and by sign-out observe refusals without requesting session renewal. */
export const serverWithoutRenewal = observedServer(false);
