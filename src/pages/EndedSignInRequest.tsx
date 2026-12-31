import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { dataOf, useLiveQuery, whenSignedIn } from "../liveQueries";
import { userError } from "../problem";
import type { SignInRequestId } from "../signInRequestLink/parse";
import { ErrorText, Heading, Note, Panel } from "../theme/components";
import { Spinner } from "../theme/tamagui";
import { SignInRequestDetails } from "./SignInRequestDetails";

const START_AGAIN = "Start a new sign-in from the other device to get a fresh link.";

/**
 * A request the server no longer has. The account it asked still sees what it said, once it expired unanswered
 * (`signInRequests:describeExpired`). Everyone else sees only that it can't be approved, as for a request that was answered
 * or never existed, and as on a server from before that function, which fails it. Nothing here approves or refuses.
 */
export function EndedSignInRequest({
  requestId,
  maybeSessionToken,
}: {
  readonly requestId: SignInRequestId;
  readonly maybeSessionToken: Option.Option<string>;
}) {
  const expired = useLiveQuery(
    api.signInRequests.describeExpired,
    whenSignedIn(maybeSessionToken, (sessionToken) => ({ sessionToken, requestId })),
    { cache: false },
  );
  // Signed out, the query is skipped, which also reads as loading.
  const isLoading = expired._tag === "Loading" && Option.isSome(maybeSessionToken);
  return Option.match(Option.flatMap(dataOf(expired), Option.fromNullOr), {
    onSome: (request) => (
      <>
        <Heading>Sign-In Request Expired</Heading>
        <Panel>
          <SignInRequestDetails request={request} />
          <Note>{START_AGAIN}</Note>
        </Panel>
      </>
    ),
    onNone: () => (
      <>
        <Heading>Approve Sign-In?</Heading>
        {isLoading ? (
          <Panel>
            <Spinner color="color" />
          </Panel>
        ) : (
          <ErrorText>{userError("This sign-in request can’t be approved.", "It has expired or was already completed.", START_AGAIN)}</ErrorText>
        )}
      </>
    ),
  });
}
