import { Array as Arr, Option, Predicate, Result } from "effect";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  explainActionRequestError,
  getNextChange,
  getStanding,
  isSameRequest,
  learnRequests,
  readActionRequest,
  readActionRequests,
  readFoundRequest,
  verificationOf,
  type ActionRequest,
  type HeardFromServers,
  type KnownRequests,
  type ReceivedAnswer,
} from "./actionRequests";
import { withoutRestart } from "./appUpdate/holds";
import { getOrganizationServer, organizationRequests } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { onForeground } from "./foreground";
import {
  dataOf,
  decodeRead,
  hasData,
  LiveRead,
  useDecodedRead,
  useLiveQuery,
  useOrganizationQuery,
  useQueriesOfServers,
  useSameList,
  useSessionToken,
  whenSignedIn,
} from "./liveQueries";
import { Problem, serverUnavailableProblem } from "./problem";
import { getOrganizations } from "./server";
import { askForPasskey, decodeOrganizations, organizationsListQuery, signedInToken, signInRequired, type Organization } from "./session";
import { sessionIsCurrent } from "./sessionState";
import { useStableOption } from "./stableOption";
import { createTimer } from "./timer";

/**
 * Requests to approve an action, from each organization's own server. Nothing here is kept on the device: what a passkey
 * signs, its answer and the session token go to that organization's server and nowhere else.
 */

const listPending = makeFunctionReference<"query", Record<string, never>, unknown>("twoFactor:listPending");
const getChallenge = makeFunctionReference<"query", { challengeId: string }, unknown>("twoFactor:getChallenge");
const deny = makeFunctionReference<"mutation", { challengeId: string }, unknown>("twoFactor:deny");

type Requests = ReturnType<typeof organizationRequests>;
type Approval = { readonly challengeId: string; readonly verification: ReturnType<typeof verificationOf> };
/** An action, because the server may have to read which Android apps jive.sh grants its passkeys to. */
const sendApproval = (server: Requests, args: Approval) => server.action(makeFunctionReference<"action", Approval, unknown>("twoFactor:approve"), args);

const APPROVALS_UNAVAILABLE = serverUnavailableProblem("approvals");
const GONE = new Problem({
  why: "This organization’s server no longer has it for you to decide.",
  recoveryAction: "Go back to Approvals to see what is waiting.",
});
const UNSIGNABLE = new Problem({
  why: "This organization’s server gave nothing for your passkey to sign.",
  recoveryAction: "Deny it, and have it asked for again.",
});

/** Jive's passkeys belong to jive.sh, on the website and in the app. */
const RELYING_PARTY = "jive.sh";

const explained = <T>(read: LiveRead<T>): LiveRead<T> => (read._tag === "Failed" ? LiveRead.Failed({ error: explainActionRequestError(read.error) }) : read);

/**
 * What a live query answered, with when it arrived. Each answer is timed once, as it is first drawn: another
 * organization's answer, or a new drawing, never times it again.
 */
function useReceived(): (answer: unknown) => ReceivedAnswer {
  const arrivals = useRef(new WeakMap<object, number>());
  return useCallback((answer) => {
    const now = Date.now();
    if (!Predicate.isObjectOrArray(answer)) return { answer, receivedAt: now };
    const receivedAt = Option.getOrElse(Option.fromUndefinedOr(arrivals.current.get(answer)), () => now);
    arrivals.current.set(answer, receivedAt);
    return { answer, receivedAt };
  }, []);
}

/** The time now, read again whenever the time left until one of `ends` reads differently or runs out. */
export function useNowUntil(ends: ReadonlyArray<number>): number {
  const [turn, readAgain] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  const maybeNext = useStableOption(getNextChange({ ends, now }));
  useEffect(() => {
    if (Option.isNone(maybeNext)) return () => {};
    const timer = createTimer();
    timer.start(readAgain, Math.max(0, maybeNext.value - Date.now()));
    return () => timer.stop();
  }, [maybeNext, turn]);
  return now;
}

/** One that awaits its first deploy, or has no server, has nothing that could ask. */
const hasServer = (organization: Organization): boolean =>
  !organization.awaitingFirstDeploy && Option.isSome(Option.fromUndefinedOr(organization.convexServer));

/** Asks each organization's server once what waits. One that can't answer is left out of the answers. */
async function askOrganizations(sessionToken: string): Promise<HeardFromServers> {
  const organizations = Result.getOrThrow(decodeOrganizations(await getOrganizations(sessionToken))).filter(hasServer);
  const answered = new Map<string, ReadonlyArray<ActionRequest>>();
  const ask = async (organization: Organization) => {
    const answer = await organizationRequests(organization, APPROVALS_UNAVAILABLE).query(listPending, {});
    const maybeRequests = Result.getSuccess(readActionRequests({ answer, receivedAt: Date.now() }));
    if (Option.isSome(maybeRequests)) answered.set(organization.name, maybeRequests.value);
  };
  await Promise.allSettled(organizations.map(ask));
  return { organizations: organizations.map(({ name }) => name), answered };
}

/** The servers are asked for the count at most this often, however the person moves about. */
const ASK_AGAIN_MS = 60_000;

/**
 * How many requests wait, for the tabs. It keeps no query open: each organization's server is asked once when the app
 * opens or comes to the front and when Account is opened, and a request leaves the count when it expires. While the list
 * is open, which follows the servers itself, nothing is asked here, and the count learns from the list.
 */
export function useWaitingCount({ isAccountOpen, isListOpen }: { readonly isAccountOpen: boolean; readonly isListOpen: boolean }) {
  const maybeToken = useSessionToken();
  const [known, setKnown] = useState<KnownRequests>(() => new Map());
  const heardAt = useRef(0);
  const learn = useCallback((heard: HeardFromServers) => {
    if (heard.answered.size > 0) heardAt.current = Date.now();
    setKnown((before) => learnRequests({ known: before, heard }));
  }, []);
  const ask = useCallback(() => {
    if (Option.isNone(maybeToken) || Date.now() - heardAt.current < ASK_AGAIN_MS) return;
    heardAt.current = Date.now();
    // Without an answer the count stays what it was, and the list says which organization gave none.
    askOrganizations(maybeToken.value).then(learn, () => {});
  }, [maybeToken, learn]);
  useEffect(() => {
    if (isListOpen) return () => {};
    ask();
    return onForeground(ask);
  }, [ask, isListOpen]);
  useEffect(() => {
    if (isAccountOpen && !isListOpen) ask();
  }, [ask, isAccountOpen, isListOpen]);
  const requests = [...known.values()].flat();
  const now = useNowUntil(requests.map(({ endsAt }) => endsAt));
  return { count: requests.filter((request) => getStanding({ request, now }) === "waiting").length, learn };
}

/** The account's organizations, followed while a page needs them. */
export const useAccountOrganizations = (): LiveRead<ReadonlyArray<Organization>> =>
  useDecodedRead(
    useLiveQuery(
      organizationsListQuery,
      whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
    ),
    decodeOrganizations,
  );

/** A request and the organization whose server has it. */
export interface WaitingRequest {
  readonly organization: string;
  readonly request: ActionRequest;
}

/** What waits for this account's answer in all its organizations. An organization without an answer is named, never left out. */
export interface WaitingRequests {
  readonly organizations: LiveRead<ReadonlyArray<Organization>>;
  /** The next to expire first. */
  readonly requests: ReadonlyArray<WaitingRequest>;
  /** The organizations whose servers have not answered, or whose last answer is from before their connection dropped. */
  readonly unanswered: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<{ readonly organization: string; readonly error: Error }>;
  readonly now: number;
  /** The same, for the count beside the tabs. None before the organizations are known, and the same Option until something changes. */
  readonly maybeHeard: Option.Option<HeardFromServers>;
}

/** Follows every organization's server for as long as the list is open, one query each. */
export function useWaitingRequests(): WaitingRequests {
  const organizations = useAccountOrganizations();
  const served = Option.getOrElse(dataOf(organizations), () => [])
    .filter(hasServer)
    .flatMap((organization) => Option.toArray(Option.map(getOrganizationServer(organization), (server) => ({ name: organization.name, server }))));
  const names = useSameList(served.map(({ name }) => name));
  const answers = useQueriesOfServers(served.map(({ server }) => ({ server, query: listPending, args: {}, cache: false })));
  const receive = useReceived();
  const byOrganization = useMemo(
    () =>
      Arr.zip(names, answers).map(([organization, read]) => ({
        organization,
        read: explained(decodeRead(read, (answer) => readActionRequests(receive(answer)))),
      })),
    [names, answers, receive],
  );
  const isKnown = Option.isSome(dataOf(organizations));
  const maybeHeard = useMemo((): Option.Option<HeardFromServers> => {
    if (!isKnown) return Option.none();
    const answered = new Map<string, ReadonlyArray<ActionRequest>>();
    for (const { organization, read } of byOrganization) if (hasData(read)) answered.set(organization, read.data);
    return Option.some({ organizations: names, answered });
  }, [isKnown, names, byOrganization]);
  const listed = byOrganization.flatMap(({ organization, read }) =>
    Option.getOrElse(dataOf(read), () => []).map((request): WaitingRequest => ({ organization, request })),
  );
  const now = useNowUntil(listed.map(({ request }) => request.endsAt));
  return {
    organizations,
    maybeHeard,
    requests: listed.filter(({ request }) => getStanding({ request, now }) === "waiting").sort((left, right) => left.request.endsAt - right.request.endsAt),
    unanswered: byOrganization.flatMap(({ organization, read }) => (read._tag === "Loading" || read._tag === "Saved" ? [organization] : [])),
    failed: byOrganization.flatMap(({ organization, read }) => (read._tag === "Failed" ? [{ organization, error: read.error }] : [])),
    now,
  };
}

/** One request as its organization's server has it now, and none when the server has none that this account may decide. */
export const useActionRequest = ({ organization, challengeId }: { readonly organization: Organization; readonly challengeId: string }) => {
  const read = useOrganizationQuery(organization, { query: getChallenge, args: { challengeId }, unavailable: APPROVALS_UNAVAILABLE }, { cache: false });
  const receive = useReceived();
  return useMemo(() => explained(decodeRead(read, (answer) => readFoundRequest(receive(answer)))), [read, receive]);
};

/** What came of an answer: whether the server took it, and the request as the server then gave it. */
export interface Answered {
  readonly taken: boolean;
  readonly maybeRequest: Option.Option<ActionRequest>;
}

interface AnswerInput {
  readonly organization: Organization;
  /** The request the person read. */
  readonly shown: ActionRequest;
}

/** The request as its server has it at this moment. */
const askForRequest = async (server: Requests, challengeId: string): Promise<ActionRequest> => {
  const answer = await server.query(getChallenge, { challengeId });
  return Option.getOrThrowWith(Result.getOrThrow(readFoundRequest({ answer, receivedAt: Date.now() })), () => GONE);
};

/**
 * Approves the request the person read with one of the account's passkeys. The server is asked for it again first: one
 * that changed, expired or was decided meanwhile is given back and no passkey is asked for. The passkey signs the
 * server's own challenge for exactly this request, unchanged.
 */
export const approveActionRequest = ({ organization, shown }: AnswerInput): Promise<Answered> =>
  withoutRestart("approval", async () => {
    const { challengeId, webAuthnChallenge } = shown;
    const sessionToken = await signedInToken();
    const server = organizationRequests(organization, APPROVALS_UNAVAILABLE);
    const fresh = await askForRequest(server, challengeId);
    if (!isSameRequest(fresh, shown) || getStanding({ request: fresh, now: Date.now() }) !== "waiting") {
      return { taken: false, maybeRequest: Option.some(fresh) };
    }
    if (webAuthnChallenge === "") throw UNSIGNABLE;
    const signed = await askForPasskey({ challenge: webAuthnChallenge, rpId: RELYING_PARTY, userVerification: "required" });
    if (!(await sessionIsCurrent(sessionToken))) throw signInRequired();
    const answer = await sendApproval(server, { challengeId, verification: verificationOf(signed) });
    return { taken: true, maybeRequest: readActionRequest({ answer, receivedAt: Date.now() }) };
  });

/**
 * Denies the request, which takes no passkey. The server is asked for it again first here too, so denying again after no
 * answer shows what became of it instead of a refusal.
 */
export const denyActionRequest = ({ organization, shown }: AnswerInput): Promise<Answered> =>
  withoutRestart("approval", async () => {
    const { challengeId } = shown;
    const server = organizationRequests(organization, APPROVALS_UNAVAILABLE);
    const fresh = await askForRequest(server, challengeId);
    if (getStanding({ request: fresh, now: Date.now() }) !== "waiting") return { taken: false, maybeRequest: Option.some(fresh) };
    const answer = await server.mutation(deny, { challengeId });
    return { taken: true, maybeRequest: readActionRequest({ answer, receivedAt: Date.now() }) };
  });
