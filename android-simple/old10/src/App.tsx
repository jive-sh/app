import { AccountPage } from "./pages/AccountPage";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { Screen } from "./pages/Screen";
import { useVisit } from "./signInRequestLink";
import { ThemeProvider } from "./theme";

/**
 * One screen at a time (`expo.web.output: "single"` on the website): a sign-in request to approve, reached by a
 * `/login?request=<id>` link or, in the app, a sign-in notification; an "Add a phone" link scanned on the phone;
 * otherwise the account page, the home page. Signing in on the login page and approving a request both end there.
 * Every screen is drawn in the chosen theme, with the running version at its bottom (`Screen`).
 */
export default function App() {
  return (
    <ThemeProvider>
      <Screen>
        <Page />
      </Screen>
    </ThemeProvider>
  );
}

function Page() {
  const { visit, goHome } = useVisit();
  if (visit === undefined) return <AccountPage onSignedIn={goHome} />;
  return visit.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} onApproved={goHome} />
    : <AddThisPhonePage key={visit.link.requestId} link={visit.link} />;
}
