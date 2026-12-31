import { Data, Option } from "effect";
import { createTimer } from "./timer";

/** The whole answer didn't arrive in time. The request is cancelled, and the server may still have done what it asked for. */
export class NoAnswerInTime extends Data.TaggedError("NoAnswerInTime") {}

/** HTTP's "Request Timeout": what Convex answers when its own limit for a request ran out first. */
const GAVE_UP = 408;

/**
 * `fetch`, with a limit for the whole answer, its body included: Android sets none of its own. The body is read here
 * because a cancelled request doesn't fail one that is being read there. Expo's fetch then gives the part that had
 * arrived as if it were all of it.
 */
export async function fetchWithin({ limitMs, request }: { readonly limitMs: number; readonly request: Parameters<typeof fetch> }): Promise<Response> {
  const cancelling = new AbortController();
  const timer = createTimer();
  const late = new Promise<never>((_, reject) => {
    timer.start(() => {
      reject(new NoAnswerInTime());
      cancelling.abort();
    }, limitMs);
  });
  const readAnswer = async () => {
    const init = Option.getOrElse(Option.fromUndefinedOr(request[1]), () => ({}));
    const response = await fetch(request[0], { ...init, signal: cancelling.signal });
    if (response.status === GAVE_UP) throw new NoAnswerInTime();
    return new Response(await response.text(), { status: response.status });
  };
  try {
    return await Promise.race([readAnswer(), late]);
  } finally {
    timer.stop();
  }
}
