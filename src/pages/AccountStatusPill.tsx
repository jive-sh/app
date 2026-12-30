import { accountStatusLabel, type AccountStatus } from "../connectorAccountStatus";
import { NotTrustedLabel } from "../theme/components";

/** What an account needs a person for, on a box with ⚠, so it never rests on colour. Nothing for a connected one. */
export function AccountStatusPill({ status }: { readonly status: AccountStatus }) {
  if (status === "Connected") return <></>;
  return <NotTrustedLabel fontSize={12}>{`⚠ ${accountStatusLabel[status]}`}</NotTrustedLabel>;
}
