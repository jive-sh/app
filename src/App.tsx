import { AccountPage } from "./pages/AccountPage";
import { AddThisPhonePage } from "./pages/AddThisPhonePage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { useVisit } from "./signInRequestLink";

/**
 * One screen at a time (`expo.web.output: "single"` on the website): a sign-in request to approve, reached by a
 * `/login?request=<id>` link or, in the app, a sign-in notification; an "Add a phone" link scanned on the phone;
 * otherwise the account page.
 */
export default function App() {
  const visit = useVisit();
  if (visit === undefined) return <AccountPage />;
  return visit.kind === "approve"
    ? <ApproveSignInRequestPage key={visit.requestId} visit={visit} />
    : <AddThisPhonePage key={visit.link.requestId} link={visit.link} />;
}
