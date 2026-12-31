import { Option } from "effect";
import { setupAccountName, type SetupAccount, type SetupStep } from "../accountSetup";
import { Value } from "../theme/components";

/** What signing in to a connected account again takes on its page. */
export interface SignInAgain {
  /** Whether this page can sign in to the connector's system. */
  readonly isOffered: boolean;
}

const signInAgainText = ({ isOffered }: SignInAgain): string =>
  isOffered ? "Tap “Edit”, then “Save & reconnect”." : "Sign in again where this account was connected.";

/** The first step of every account. A connected account has signed in, so only a sign-in that expired leaves it to do. */
export function signInSetupStep({
  account,
  isExpired,
  signInAgain,
}: {
  readonly account: SetupAccount;
  readonly isExpired: boolean;
  readonly signInAgain: SignInAgain;
}): SetupStep {
  const { organizationName, connectorName, maybeAccountName } = account;
  const use = `use ${connectorName} as ${setupAccountName(account)}`;
  return {
    id: "signIn",
    done: !isExpired,
    name: `Sign in to ${connectorName}`,
    purpose: isExpired ? `The sign-in expired, so ${organizationName} can’t ${use}.` : `Lets ${organizationName} ${use}.`,
    doneDetail: Option.match(maybeAccountName, { onNone: () => "Signed in", onSome: (name) => `Signed in as ${name}` }),
    drawToDo: ({ isOpen }) => (isOpen ? <Value>{signInAgainText(signInAgain)}</Value> : <></>),
  };
}
