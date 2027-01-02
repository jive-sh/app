import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { DiagramClient } from "./diagramClient";
import { AccessTokenUnreachable, ConvexNetworkError, ConvexServerFault, mayLackFunction } from "./errors";
import { makeFunctionReference } from "./functions";
import { Answer } from "./liveServer";

/** What the diagram hears of a server that is out of reach, and of one that answers with an error. */

const query = makeFunctionReference<"query", Record<string, never>, string>("workflowView:activityNow");
const offline = new ConvexNetworkError({ server: "organization:one", cause: "offline" });
const broken = new ConvexServerFault({ server: "organization:one", kind: "serverError", cause: "Server Error" });
const BEFORE_ANSWERING = [
  Answer.Interrupted(),
  Answer.Unavailable({ error: new AccessTokenUnreachable({ cause: "offline" }) }),
  Answer.Unavailable({ error: offline }),
];

/** A diagram's client on a server that says this and then nothing more, and how many of its questions are still followed. */
function play(...answers: ReadonlyArray<Answer>) {
  let following = 0;
  const client = new DiagramClient({
    url: "https://organization.example",
    server: {
      name: "organization:one",
      answers: () =>
        Stream.unwrap(
          Effect.sync(() => {
            following++;
            return Stream.ensuring(
              Stream.concat(Stream.fromIterable(answers), Stream.never),
              Effect.sync(() => {
                following--;
              }),
            );
          }),
        ),
    },
    onClose: () => {},
  });
  const heard = new Array<string>();
  const causes = new Array<unknown>();
  const hear = [
    (answer: string) => {
      heard.push(answer);
    },
    (error: Error) => {
      heard.push("error");
      causes.push(error.cause);
    },
  ] as const;
  return { client, heard, causes, hear, following: () => following };
}
const settle = () => Bun.sleep(10);

test("a followed query keeps quiet about a Server Error and an outage, and tells each answer", async () => {
  const { client, heard, hear, following } = play(...BEFORE_ANSWERING, Answer.Unavailable({ error: broken }), Answer.Answered({ data: "first" }));
  const stop = client.onUpdate(query, {}, ...hear);
  await settle();
  expect(heard).toEqual(["first"]);
  stop();
  await settle();
  expect(following()).toBe(0);
});

test("each reply is told, a Server Error with the server's own error behind it, and an outage isn't one", async () => {
  const { client, heard, causes, hear, following } = play(
    ...BEFORE_ANSWERING,
    Answer.Unavailable({ error: broken }),
    Answer.Answered({ data: "first" }),
    Answer.Answered({ data: "second" }),
  );
  const stop = client.onReply({ query, args: {}, once: false }, ...hear);
  await settle();
  expect(heard).toEqual(["error", "first", "second"]);
  expect(causes).toEqual([broken]);
  expect(following()).toBe(1);
  stop();
  await settle();
  expect(following()).toBe(0);
});

test("one reply waits out an outage, and the query isn't followed after it", async () => {
  const { client, heard, hear, following } = play(...BEFORE_ANSWERING, Answer.Answered({ data: "first" }), Answer.Answered({ data: "second" }));
  client.onReply({ query, args: {}, once: true }, ...hear);
  await settle();
  expect(heard).toEqual(["first"]);
  expect(following()).toBe(0);
});

test.each([
  { says: "that it has no such function", error: new ConvexServerFault({ server: "one", kind: "functionNotFound", cause: "missing" }), mayLack: true },
  { says: "only Server Error, as in production", error: broken, mayLack: true },
  { says: "an error of its own", error: new ConvexServerFault({ server: "one", kind: "unexpected", cause: "The readings broke" }), mayLack: false },
  { says: "nothing, out of reach", error: offline, mayLack: false },
])("a server that says $says may lack the function: $mayLack", ({ error, mayLack }) => {
  expect(mayLackFunction(error)).toBe(mayLack);
});
