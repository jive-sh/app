import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { Option } from "effect";
import type { Page } from "playwright";
import { getPostedCall, type PostedCall } from "./postedCall";

/** A call as one of a test's servers gets it. */
export interface ServerCall extends PostedCall {
  readonly url: URL;
  /** A live query's read, as against a one-time call over HTTP. */
  readonly subscription: boolean;
}

/** What a server answers when it refuses, in its own words. */
class Refusal {
  constructor(readonly reason: string) {}
}
export const refuse = (reason: string): unknown => new Refusal(reason);
/** What a server answers when a function of its own breaks. */
class Fault {
  constructor(readonly message: string) {}
}
export const fail = (message: string): unknown => new Fault(message);
/** What an older server answers to a function that it doesn't have. */
export const lacks = (name: string): unknown => fail(`Could not find public function for '${name}'`);
/** The same in production, where Convex says no more than this of any error. */
export const LACKS_IN_PRODUCTION: unknown = fail("[Request ID: fixture] Server Error");
/** What a server answers that can't be reached, or that has no such function. */
export const UNREACHABLE: unknown = Symbol("unreachable");

/**
 * Answers every request a page makes: its own files from `origin`, a call of Jive's or an organization's server with
 * what `answer` gives, and nothing else, so no test reaches a real server.
 */
export const playServers = (page: Page, { origin, answer }: { readonly origin: string; readonly answer: (call: ServerCall) => unknown }) =>
  page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return await route.continue();
    if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
    const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
    if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
    const maybeCall = getPostedCall(request);
    if (Option.isNone(maybeCall)) return await route.abort();
    const sent = request.headers();
    const reply: unknown = await answer({
      ...maybeCall.value,
      url,
      subscription: "x-jive-fixture-subscription" in sent,
    });
    if (reply === UNREACHABLE) return await route.abort();
    const json =
      reply instanceof Refusal
        ? { status: "error", errorData: reply.reason, errorMessage: reply.reason }
        : reply instanceof Fault
          ? { status: "error", errorMessage: reply.message }
          : { status: "success", value: reply };
    await route.fulfill({ status: 200, headers, json: { ...json, logLines: [] } });
  });
