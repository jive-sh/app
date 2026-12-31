import { Array as Arr, Equal, Option, pipe, Result, Schema } from "effect";
import { ConvexServerFault, isFunctionNotFoundMessage, unwrapConvexErrorData } from "./convex/errors";
import { Problem, type ErrorDetail } from "./problem";

/**
 * Requests to approve one action on one of an organization's resources, as its own server gives them
 * (`twoFactor:listPending`, `twoFactor:getChallenge`, from jive-abstract-organization 0.101.1). Kept free of React Native
 * imports so unit tests can import it directly under Bun.
 */

const RequestAnswer = pipe(
  Schema.Struct({
    challengeId: Schema.String,
    /** What the passkey signs, computed for the account that asked, over the exact change. Empty when it can't be signed. */
    webAuthnChallenge: Schema.String,
    actor: Schema.Literals(["human", "agent"]),
    /** `account:<id>` for a person, `workflow:<name>` for an agent. */
    requestedBy: Schema.String,
    actionLabel: Schema.String,
    resourceTypeLabel: Schema.String,
    targetLabel: Schema.String,
    changeSummary: Schema.String,
    maybeDeviceId: Schema.OptionFromOptionalKey(Schema.String),
    /** What that person calls the device. Sent from jive-abstract-organization 0.107.0 on, for a session that has synced since. */
    maybeDeviceName: Schema.OptionFromOptionalKey(Schema.String),
    maybeWorkflow: Schema.OptionFromOptionalKey(Schema.String),
    maybeStep: Schema.OptionFromOptionalKey(Schema.String),
    maybeRule: Schema.OptionFromOptionalKey(Schema.String),
    status: Schema.Literals(["pending", "approved", "denied", "consumed", "expired"]),
    createdAt: Schema.Number,
    expiresAt: Schema.Number,
    /** The server's time as it answered. A server without it is older than this interface. */
    serverNow: Schema.Number,
    maybeDecidedBy: Schema.OptionFromOptionalKey(Schema.String),
    maybeDecidedAt: Schema.OptionFromOptionalKey(Schema.Number),
    maybeConsumedAt: Schema.OptionFromOptionalKey(Schema.Number),
  }),
  Schema.encodeKeys({
    maybeDeviceId: "deviceId",
    maybeDeviceName: "deviceName",
    maybeWorkflow: "workflow",
    maybeStep: "step",
    maybeRule: "description",
    maybeDecidedBy: "decidedBy",
    maybeDecidedAt: "decidedAt",
    maybeConsumedAt: "consumedAt",
  }),
);
type RequestAnswer = typeof RequestAnswer.Type;

/** A request as its server gave it, with its end on this device's clock, which may be wrong. */
export interface ActionRequest extends Omit<RequestAnswer, "serverNow"> {
  /** When it expires by this device's clock. `expiresAt` is the real moment, to show. */
  readonly endsAt: number;
}

/** What the server answers about one request. It says "missing" of one the account may not decide, too. */
const FoundRequest = Schema.Union([
  Schema.Struct({ status: Schema.Literal("found"), challenge: RequestAnswer }),
  Schema.Struct({ status: Schema.Literal("missing") }),
]);

const decodeRequests = Schema.decodeUnknownResult(Schema.Array(RequestAnswer));
const decodeFound = Schema.decodeUnknownResult(FoundRequest);
const decodeRequest = Schema.decodeUnknownOption(RequestAnswer);

const OUTDATED_SERVER = new Problem({
  why: "This organization’s server is too old for approvals.",
  recoveryAction: "Ask an organization owner to update it to version 0.101.1 or newer.",
});

/** What a server answered, and when it arrived by this device's clock. */
export interface ReceivedAnswer {
  readonly answer: unknown;
  readonly receivedAt: number;
}

/** The server says how long is left, so what this device takes the time to be never matters. */
const endingHere =
  (receivedAt: number) =>
  ({ serverNow, ...request }: RequestAnswer): ActionRequest => ({ ...request, endsAt: receivedAt + request.expiresAt - serverNow });

export const readActionRequest = ({ answer, receivedAt }: ReceivedAnswer): Option.Option<ActionRequest> =>
  Option.map(decodeRequest(answer), endingHere(receivedAt));

/** An answer in another shape comes from a server older than this interface. */
export const readActionRequests = ({ answer, receivedAt }: ReceivedAnswer): Result.Result<ReadonlyArray<ActionRequest>, Error> =>
  Result.mapBoth(decodeRequests(answer), {
    onFailure: () => OUTDATED_SERVER,
    onSuccess: (requests) => requests.map(endingHere(receivedAt)),
  });

/** The request, none when the server has none that this account may decide. */
export const readFoundRequest = ({ answer, receivedAt }: ReceivedAnswer): Result.Result<Option.Option<ActionRequest>, Error> =>
  Result.mapBoth(decodeFound(answer), {
    onFailure: () => OUTDATED_SERVER,
    onSuccess: (found) => (found.status === "found" ? Option.some(endingHere(receivedAt)(found.challenge)) : Option.none()),
  });

/** The server's refusals (`ConvexError({ tag, message })`), in plain words. Its own words reach nobody. */
const REFUSALS: ReadonlyArray<{ readonly tag: string; readonly says: RegExp; readonly detail: ErrorDetail }> = [
  {
    tag: "TwoFactorAccessRefused",
    says: /^Only a member/,
    detail: {
      why: "This organization’s server doesn’t accept your session.",
      recoveryAction: "Try again in a moment. If this stays, ask an organization owner whether you’re still a member.",
    },
  },
  {
    tag: "TwoFactorAccessRefused",
    says: /./,
    detail: { why: "Your account isn’t allowed to decide it.", recoveryAction: "Ask an organization admin to decide it." },
  },
  {
    tag: "TwoFactorChallengeNotFound",
    says: /./,
    detail: { why: "This organization’s server no longer has it.", recoveryAction: "Go back to Approvals to see what is waiting." },
  },
  {
    tag: "TwoFactorChallengeNotPending",
    says: /./,
    detail: { why: "Someone has already decided it.", recoveryAction: "Go back to Approvals to see what is waiting." },
  },
  {
    tag: "TwoFactorChallengeExpired",
    says: /./,
    detail: { why: "It expired before your answer arrived.", recoveryAction: "Whoever asked has to ask again." },
  },
  {
    tag: "TwoFactorVerificationFailed",
    says: /not registered to the approving account/,
    detail: { why: "This organization’s server doesn’t know that passkey as yours.", recoveryAction: "Try again with another of your account’s passkeys." },
  },
  {
    tag: "TwoFactorVerificationFailed",
    says: /./,
    detail: { why: "This organization’s server couldn’t verify your passkey’s answer.", recoveryAction: "Try again, or use a different passkey." },
  },
];
const readRefusal = Schema.decodeUnknownOption(Schema.Struct({ tag: Schema.String, message: Schema.String }));

const isFunctionMissing = (error: Error): boolean =>
  error instanceof ConvexServerFault ? error.kind === "functionNotFound" : isFunctionNotFoundMessage(error.message);

/** The same failure, in the words above when it is one of these. */
export function explainActionRequestError(error: Error): Error {
  if (isFunctionMissing(error)) return OUTDATED_SERVER;
  return pipe(
    unwrapConvexErrorData(error),
    Option.flatMap(readRefusal),
    Option.flatMap(({ tag, message }) => Arr.findFirst(REFUSALS, (refusal) => refusal.tag === tag && refusal.says.test(message))),
    Option.match({ onNone: () => error, onSome: ({ detail }) => new Problem(detail) }),
  );
}

/**
 * Where a request is now. The server marks one expired only when someone uses it, so the time decides:
 * - `waiting`: for a person's answer;
 * - `approved`: allowed, and not used yet;
 * - `used`: allowed, and done;
 * - `lapsed`: allowed, and not used in time;
 * - `denied`;
 * - `expired`: nobody answered in time.
 */
export type Standing = "waiting" | "approved" | "used" | "lapsed" | "denied" | "expired";

export function getStanding({ request, now }: { readonly request: ActionRequest; readonly now: number }): Standing {
  const isOver = now >= request.endsAt;
  switch (request.status) {
    case "pending":
      return isOver ? "expired" : "waiting";
    case "approved":
      return isOver ? "lapsed" : "approved";
    case "consumed":
      return "used";
    case "denied":
      return "denied";
    case "expired":
      return Option.isSome(request.maybeDecidedBy) ? "lapsed" : "expired";
  }
}

/**
 * Whether this is still, in everything it says and in what a passkey would sign, the request the person has read. Each
 * answer finds `endsAt` anew, a few milliseconds apart, and `expiresAt` says the same exactly.
 */
export const isSameRequest = ({ endsAt: _, ...one }: ActionRequest, { endsAt: __, ...other }: ActionRequest): boolean => Equal.equals(one, other);

/** A request the server gave in answer to this page, and the live answer that was on screen then. */
export interface HeardRequest {
  readonly request: ActionRequest;
  readonly over: ActionRequest;
}

const isDecided = ({ status }: ActionRequest): boolean => status !== "pending";

/** The newest of the live answer and what this page heard: the live one, once it changed, unless that is older than a decision. */
export const getNewestRequest = ({ live, maybeHeard }: { readonly live: ActionRequest; readonly maybeHeard: Option.Option<HeardRequest> }): ActionRequest =>
  pipe(
    maybeHeard,
    Option.filter(({ request, over }) => over === live || (isDecided(request) && !isDecided(live))),
    Option.match({ onNone: () => live, onSome: ({ request }) => request }),
  );

/** Each organization's requests, by its name, as its server last gave them. */
export type KnownRequests = ReadonlyMap<string, ReadonlyArray<ActionRequest>>;

/** What was just heard: the account's organizations that have a server, and the requests of those that answered. */
export interface HeardFromServers {
  readonly organizations: ReadonlyArray<string>;
  readonly answered: KnownRequests;
}

/** What is known after hearing it. An organization that didn't answer keeps its last answer, and one that is gone has none. */
export function learnRequests({ known, heard }: { readonly known: KnownRequests; readonly heard: HeardFromServers }): KnownRequests {
  const next = new Map<string, ReadonlyArray<ActionRequest>>();
  for (const name of heard.organizations) {
    const maybeRequests = Option.orElse(Option.fromUndefinedOr(heard.answered.get(name)), () => Option.fromUndefinedOr(known.get(name)));
    if (Option.isSome(maybeRequests)) next.set(name, maybeRequests.value);
  }
  return next;
}

const MINUTE = 60_000;

/** `8 minutes left`. */
export function timeLeftText({ endsAt, now }: { readonly endsAt: number; readonly now: number }): string {
  const minutes = Math.floor((endsAt - now) / MINUTE);
  return minutes < 1 ? "less than a minute left" : `${minutes} minute${minutes === 1 ? "" : "s"} left`;
}

/** When the time left until one of these next reads differently or runs out. None when all have run out. */
export function getNextChange({ ends, now }: { readonly ends: ReadonlyArray<number>; readonly now: number }): Option.Option<number> {
  const changes = ends
    .filter((endsAt) => endsAt > now)
    .map((endsAt) => {
      const minutes = Math.floor((endsAt - now) / MINUTE);
      return minutes < 1 ? endsAt : endsAt - minutes * MINUTE + 1;
    });
  return changes.length === 0 ? Option.none() : Option.some(Math.min(...changes));
}

/** Who asked, or who decided: `maybeName` is none when nobody reported one. */
export interface NamedAccount {
  readonly maybeName: Option.Option<string>;
  readonly isYou: boolean;
}
/** One of an organization's members, as `organizationMemberships:list` names them. */
interface Member {
  readonly maybeAccountId: Option.Option<string>;
  readonly username: string;
  readonly you: boolean;
}

export const nameAccount = ({ accountId, members }: { readonly accountId: string; readonly members: ReadonlyArray<Member> }): NamedAccount =>
  pipe(
    Arr.findFirst(members, ({ maybeAccountId }) => Option.contains(maybeAccountId, accountId)),
    Option.match({
      onNone: () => ({ maybeName: Option.none(), isYou: false }),
      onSome: ({ username, you }) => ({ maybeName: Option.some(username), isYou: you }),
    }),
  );

const ACCOUNT_PREFIX = "account:";
const WORKFLOW_PREFIX = "workflow:";
const withoutPrefix = (text: string, prefix: string): string => (text.startsWith(prefix) ? text.slice(prefix.length) : text);

/** The agent's workflow, or the person's username. */
export const nameRequester = ({ request, members }: { readonly request: ActionRequest; readonly members: ReadonlyArray<Member> }): NamedAccount =>
  request.actor === "agent"
    ? { maybeName: Option.some(Option.getOrElse(request.maybeWorkflow, () => withoutPrefix(request.requestedBy, WORKFLOW_PREFIX))), isYou: false }
    : nameAccount({ accountId: withoutPrefix(request.requestedBy, ACCOUNT_PREFIX), members });

/** A passkey's answer, as the server takes it: these fields and no others. Android's prompt gives null for what it lacks. */
const PasskeyAnswer = pipe(
  Schema.Struct({
    id: Schema.String,
    maybeRawId: Schema.OptionFromOptionalNullOr(Schema.String),
    type: Schema.Literal("public-key"),
    response: pipe(
      Schema.Struct({
        clientDataJSON: Schema.String,
        authenticatorData: Schema.String,
        signature: Schema.String,
        maybeUserHandle: Schema.OptionFromOptionalNullOr(Schema.String),
      }),
      Schema.encodeKeys({ maybeUserHandle: "userHandle" }),
    ),
  }),
  Schema.encodeKeys({ maybeRawId: "rawId" }),
);
const readPasskeyAnswer = Schema.decodeUnknownSync(PasskeyAnswer);

/** The `verification` argument of `twoFactor:approve`, from what the passkey prompt gave. */
export function verificationOf(answer: unknown) {
  const { id, maybeRawId, type, response } = readPasskeyAnswer(answer);
  const { clientDataJSON, authenticatorData, signature, maybeUserHandle } = response;
  return {
    method: "passkey" as const,
    assertion: {
      id,
      ...Option.match(maybeRawId, { onNone: () => ({}), onSome: (rawId) => ({ rawId }) }),
      type,
      response: {
        clientDataJSON,
        authenticatorData,
        signature,
        ...Option.match(maybeUserHandle, { onNone: () => ({}), onSome: (userHandle) => ({ userHandle }) }),
      },
    },
  };
}
