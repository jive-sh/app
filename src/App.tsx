import { AccountPage } from "./pages/AccountPage";
import { ApproveSignInRequestPage } from "./pages/ApproveSignInRequestPage";
import { signInRequestOfPage } from "./session";

/**
 * jive.sh is one page app (`expo.web.output: "single"`): `/login?request=<id>` approves a program's sign-in, and
 * every other path is the account page.
 */
export default function App() {
  const approving = signInRequestOfPage();
  return approving === undefined ? <AccountPage /> : <ApproveSignInRequestPage requestId={approving} />;
}
