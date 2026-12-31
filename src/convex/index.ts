import { api } from "@jive-sh/server-client";
import { Effect, Layer, ManagedRuntime, Option, pipe, Schema } from "effect";
import { isOrganizationRefused, isSessionEnded, Problem } from "../problem";
import { serverWithoutRenewal } from "../server";
import type { Organization } from "../session";
import { endSession, getSessionToken, onSessionChanged } from "../sessionState";
import type { RequestAccessToken } from "./accessToken";
import { ANSWER_LIMITS, type AnswerLimits } from "./answerLimits";
import { DiagramClient, DiagramSession } from "./diagramClient";
import { AccessTokenRefused, AccessTokenUnreachable, NoSession, unwrapConvexErrorData } from "./errors";
import { JIVE } from "./coreServer";
import { readOnce } from "./liveServer";
import { type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";
import { createOneTimeCalls, type MutationOptions } from "./oneTimeCalls";
import { deriveOrgSessionToken } from "./orgSessionToken";
import { deviceStore } from "./liveData/deviceStore";
import { LiveDataLive } from "./liveData/impl";
import { AnswerListener, LiveData } from "./liveData/interface";
import { SavedCopiesLive } from "./liveData/savedCopies/impl";
import { SignedInServersLive } from "./signedInServers/impl";
import {
  isOrganizationServerName,
  organizationServerName,
  ServerAccess,
  ServerAddress,
  SignedInServers,
  type SignedInServer,
} from "./signedInServers/interface";

/**
 * The app's one way to Convex. Pages read through `hooks.ts` and call a server's mutations and actions through here;
 * `server.ts` does the same for Jive's own server. Nothing else imports Convex.
 */

/** The account may no longer read this server, so its token and its copies go, in memory and on the device. */
function* loseServer(name: string): Effect.fn.Return<void> {
  yield* signedInServers.close(name);
  yield* liveData.forgetServer(name);
}

const ListedOrganizations = Schema.Array(Schema.Struct({ name: Schema.String }));

/** Loses every organization that Jive's server no longer lists for this account. */
function* keepOnlyListed(answer: unknown): Effect.fn.Return<void> {
  const maybeListed = Schema.decodeUnknownOption(ListedOrganizations)(answer);
  if (Option.isNone(maybeListed)) return;
  const listed = new Set(maybeListed.value.map(({ name }) => organizationServerName(name)));
  const lost = [...(yield* liveData.getServers())].filter((name) => isOrganizationServerName(name) && !listed.has(name));
  for (const name of lost) yield* loseServer(name);
}

const AnswerListenerLive: Layer.Layer<AnswerListener> = Layer.succeed(AnswerListener, {
  *answered({ server, query, data }) {
    if (server === JIVE && query === "organizations:list") yield* keepOnlyListed(data);
  },
  /** An ended session closes the app; an organization refusal wipes that organization's saved copies. */
  *failed({ server, error, args: { sessionToken } }) {
    if (typeof sessionToken === "string" && isSessionEnded(error)) {
      yield* Effect.sync(() => {
        endSession(sessionToken);
      });
      return;
    }
    if (isOrganizationServerName(server) && isOrganizationRefused(error)) {
      yield* liveData.forgetServerCopies(server);
    }
  },
});

function* currentSession() {
  const maybeSession = yield* Effect.promise(getSessionToken);
  if (Option.isNone(maybeSession)) return yield* Effect.fail(new NoSession());
  return maybeSession.value;
}

function* organizationSession(organization: string) {
  return deriveOrgSessionToken(yield* currentSession(), organization);
}

function* requestBillingToken(): ReturnType<RequestAccessToken> {
  const sessionToken = yield* currentSession();
  return yield* Effect.tryPromise({
    try: () => serverWithoutRenewal.action(api.billing.accessToken, { sessionToken }),
    catch: (cause) => (Option.isSome(unwrapConvexErrorData(cause)) ? new AccessTokenRefused({ cause }) : new AccessTokenUnreachable({ cause })),
  });
}

const ServerAccessLive = Layer.effect(
  ServerAccess,
  Effect.gen(function* () {
    const live = yield* LiveData;
    return {
      organizationSession,
      requestBillingToken,
      *refused(server: string) {
        yield* live.forgetServer(server);
      },
    };
  }),
);

/** Lives as long as the app does, so nothing disposes it. */
const runtime = ManagedRuntime.make(
  pipe(
    SignedInServersLive,
    Layer.provide(ServerAccessLive),
    Layer.provideMerge(LiveDataLive),
    Layer.provide(Layer.provide(SavedCopiesLive, deviceStore)),
    Layer.provide(AnswerListenerLive),
  ),
);

export const liveData = runtime.runSync(
  Effect.gen(function* () {
    return yield* LiveData;
  }),
);
/** For a page that couldn't be drawn: what it read may be why, so trying again asks the servers. */
export const forgetUnreadAnswers = (): void => Effect.runSync(Effect.gen(() => liveData.forgetUnread()));
const signedInServers = runtime.runSync(
  Effect.gen(function* () {
    return yield* SignedInServers;
  }),
);

onSessionChanged(() =>
  Effect.runSync(
    Effect.gen(function* () {
      yield* signedInServers.closeAll();
      yield* liveData.forget();
    }),
  ),
);

type OrganizationAddress = Pick<Organization, "name" | "convexServer">;

const getAddress = (organization: OrganizationAddress): Option.Option<ServerAddress> =>
  pipe(
    Option.fromNullishOr(organization.convexServer),
    Option.map(({ url }) => ServerAddress.Organization({ organization: organization.name, url })),
  );

const signedInServerAt = (address: ServerAddress): SignedInServer => Effect.runSync(Effect.gen(() => signedInServers.get(address)));

/** The organization's own server. None when Jive records no server for it. */
export const getOrganizationServer = (organization: OrganizationAddress): Option.Option<SignedInServer> =>
  Option.map(getAddress(organization), signedInServerAt);

/** The same, by its name and address alone. */
export const organizationServerAt = (address: { readonly organization: string; readonly url: string }): SignedInServer =>
  signedInServerAt(ServerAddress.Organization(address));

/** The billing server at `url`, from `billing:mine`. */
export const billingServerAt = (url: string): SignedInServer => signedInServerAt(ServerAddress.Billing({ url }));

/** One-time calls to a server, for code that awaits a promise. */
export const callsTo = (server: SignedInServer) => ({
  query: <Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>> =>
    Effect.runPromise(readOnce(server, { query, args })),
  mutation: <Mutation extends FunctionReference<"mutation">>(mutation: Mutation, args: FunctionArgs<Mutation>): Promise<FunctionReturnType<Mutation>> =>
    Effect.runPromise(Effect.gen(() => server.mutation(mutation, args))),
  action: <Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Promise<FunctionReturnType<Action>> =>
    Effect.runPromise(Effect.gen(() => server.action(action, args))),
});

/** Calls to the organization's own server. Throws `unavailable` when it has none. */
export const organizationCalls = (organization: OrganizationAddress, unavailable: Problem) =>
  pipe(
    getOrganizationServer(organization),
    Option.map(callsTo),
    Option.getOrThrowWith(() => unavailable),
  );

const AT_ONCE: MutationOptions = { skipQueue: true };
/** A person waits for each of these, so an action is given up as soon as a mutation is. */
const REQUEST_LIMITS: AnswerLimits = { ...ANSWER_LIMITS, actionMs: ANSWER_LIMITS.runMs };

/**
 * One request each to the organization's own server, for what must be true now: a live query keeps the answer it had when
 * its connection dropped, and a mutation on that connection waits until it is back. Each carries the session token of that
 * organization alone, as its connection does. Throws `unavailable` when Jive records no server for it.
 */
export const organizationRequests = (organization: OrganizationAddress, unavailable: Problem) => {
  const { name } = organization;
  const { url } = Option.getOrThrowWith(Option.fromNullishOr(organization.convexServer), () => unavailable);
  const calls = createOneTimeCalls({ server: organizationServerName(name), url: url.replace(/\/+$/, ""), limits: REQUEST_LIMITS });
  const session = Effect.gen(() => organizationSession(name));
  return {
    query: <Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>> =>
      Effect.runPromise(Effect.flatMap(session, (sessionToken) => calls.query(query, Object.assign({}, args, { sessionToken })))),
    mutation: <Mutation extends FunctionReference<"mutation">>(mutation: Mutation, args: FunctionArgs<Mutation>): Promise<FunctionReturnType<Mutation>> =>
      Effect.runPromise(Effect.flatMap(session, (sessionToken) => calls.mutation(mutation, Object.assign({}, args, { sessionToken }), AT_ONCE))),
    action: <Action extends FunctionReference<"action">>(action: Action, args: FunctionArgs<Action>): Promise<FunctionReturnType<Action>> =>
      Effect.runPromise(Effect.flatMap(session, (sessionToken) => calls.action(action, Object.assign({}, args, { sessionToken })))),
  };
};

/** Replaces the connection to the organization's server, once it may have begun to accept the app's tokens. */
export const reconnectToOrganization = (organization: OrganizationAddress): void => {
  Option.map(getOrganizationServer(organization), (server) => Effect.runFork(Effect.gen(() => server.reconnect())));
};

/** What a diagram drawn in this page reads the organization's server with. It shares the page's connection. */
export const openDiagramClient = (address: { readonly organization: string; readonly url: string }) =>
  new DiagramClient({ url: address.url, server: organizationServerAt(address), onClose: () => {} });

/** Only the selected organization's session crosses the JSON bridge to the diagram. */
export const orgSessionTokenFor = ({ organization }: { readonly organization: string }): Promise<DiagramSession> =>
  Effect.runPromise(
    pipe(
      Effect.gen(() => organizationSession(organization)),
      Effect.match({ onSuccess: (sessionToken) => DiagramSession.SignedIn({ sessionToken }), onFailure: () => DiagramSession.SignedOut() }),
    ),
  );
