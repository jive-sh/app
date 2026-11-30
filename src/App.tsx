import { useDeviceCheckIn } from "./deviceCheckIn/checkIns";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { HomePage } from "./pages/HomePage";
import { Screen } from "./pages/Screen";
import { useVisit } from "./signInRequestLink";
import { ThemeProvider } from "./theme";

/**
 * One screen at a time (`expo.web.output: "single"` on the website): a sign-in request to approve, reached by a
 * `/login?request=<id>` link or, in the app, a sign-in notification; an "Add a phone" link scanned on the phone;
 * otherwise the home page, with its Account and Organizations tabs. Signing in on the login page and approving a
 * request both end on its Account tab. Every screen is drawn in the chosen theme, with the running version at its
 * bottom (`Screen`).
 */
export default function App() {
  useDeviceCheckIn();
  return (
    <ThemeProvider>
      <Screen>
        <OpenPage />
      </Screen>
    </ThemeProvider>
  );
}

function OpenPage() {
  const { visit, goHome } = useVisit();
  if (visit === undefined) return <HomePage onSignedIn={goHome} />;
  return visit.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} onApproved={goHome} />
    : <AddThisPhonePage key={visit.link.requestId} link={visit.link} />;
}
