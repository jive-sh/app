import { afterAll } from "bun:test";
import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { Data, Option, pipe, Schema } from "effect";
import { NoAnswerInTime } from "../../fetchWithin";

/** Jive's own server, played at `fetch`: what each function answers next, and every call it heard. */

export type Reply = Data.TaggedEnum<{
  Answers: { readonly value: unknown };
  /** The function throws a `ConvexError` that says this. */
  Refuses: { readonly reason: string };
  /** An error of the server's own, which says nothing about the caller. */
  Breaks: {};
  Unreachable: {};
  /** No answer before the app's own limit, which is too long to wait for here. */
  Unanswered: {};
}>;
export const Reply = Data.taggedEnum<Reply>();

/** What the server asks a new passkey for, as `@simplewebauthn/server` writes it. */
export const CREATION_OPTIONS = {
  challenge: "c1",
  rp: { name: "Jive", id: "jive.sh" },
  user: { id: "dXNlcg", name: "amber-river-stone", displayName: "amber-river-stone" },
  pubKeyCredParams: [
    { alg: -7, type: "public-key" },
    { alg: -257, type: "public-key" },
  ],
  excludeCredentials: [{ id: "b25l", type: "public-key", transports: ["internal"] }],
  authenticatorSelection: { residentKey: "required", userVerification: "required" },
};

export interface Call {
  /** `sessions:signOut`. */
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

const CalledFunction = Schema.fromJsonString(Schema.Struct({ path: Schema.String, args: Schema.Tuple([Schema.Record(Schema.String, Schema.Unknown)]) }));

const answerOf = Reply.$match({
  Answers: ({ value }) => Response.json({ status: "success", value, logLines: [] }),
  Refuses: ({ reason }) => Response.json({ status: "error", errorMessage: reason, errorData: reason, logLines: [] }),
  Breaks: () => Response.json({ status: "error", errorMessage: "Server Error", logLines: [] }),
  Unreachable: () => {
    throw new TypeError("Network request failed");
  },
  Unanswered: () => {
    throw new NoAnswerInTime();
  },
});

const recorded = () => Response.json({ status: "recorded" });

export class FakeJiveServer {
  readonly calls: Array<Call> = [];
  /** The body of each `POST /device-check-in`, as it was sent. */
  readonly checkIns: Array<string> = [];
  checkInReply: () => Response = recorded;
  private readonly replies = new Map<string, (args: Call["args"]) => Reply | Promise<Reply>>();

  /** What `name` replies from now on. A function nobody set answers with an error, so a test sees each call it didn't expect. */
  reply(name: string, answer: (args: Call["args"]) => Reply | Promise<Reply>): void {
    this.replies.set(name, answer);
  }

  answer(name: string, value: unknown): void {
    this.reply(name, () => Reply.Answers({ value }));
  }

  /** What `name` was called with, call by call. */
  callsOf(name: string): ReadonlyArray<Call["args"]> {
    return this.calls.filter((call) => call.name === name).map(({ args }) => args);
  }

  reset(): void {
    this.calls.length = 0;
    this.checkIns.length = 0;
    this.checkInReply = recorded;
    this.replies.clear();
  }

  async hear(body: string): Promise<Response> {
    const { path: name, args } = Schema.decodeUnknownSync(CalledFunction)(body);
    this.calls.push({ name, args: args[0] });
    const reply = pipe(Option.fromUndefinedOr(this.replies.get(name)), Option.match({ onNone: () => Reply.Breaks(), onSome: (answer) => answer(args[0]) }));
    return answerOf(await reply);
  }
}

/** Answers every request to Jive's server from the one it returns, until the test file ends. */
export function playJiveServer(): FakeJiveServer {
  const server = new FakeJiveServer();
  const realFetch = globalThis.fetch;
  const play = async (...[input, ...init]: Parameters<typeof fetch>) => {
    const url = String(input);
    const body = await new Request(url, ...init).text();
    if (url === convexSiteUrl + "/device-check-in") {
      server.checkIns.push(body);
      return server.checkInReply();
    }
    if (!url.startsWith(convexUrl)) throw new Error("Only Jive's server is played here, not " + url);
    return await server.hear(body);
  };
  globalThis.fetch = Object.assign(play, { preconnect: () => {} });
  afterAll(() => {
    globalThis.fetch = realFetch;
  });
  return server;
}
