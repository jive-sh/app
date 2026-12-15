import type { Account } from "../session";
import { PageColumn, Row } from "../theme/rows";
import { UsernameSetting } from "./UsernameSetting";

export function ProfilePage({ account }: { readonly account: Account }) {
  return (
    <PageColumn>
      <Row role="group" aria-label="Account name" borderBottomWidth={0}>
        <UsernameSetting account={account} />
      </Row>
    </PageColumn>
  );
}
