import { Option, Result, Schema } from "effect";
import { makeFunctionReference, type OrNothing } from "./convex/functions";
import { type LiveRead, useDecodedRead, useOrganizationQuery } from "./liveQueries";
import { formatRepositorySlug, githubActionsUrl, githubRepositoryUrl, isMissingSshKeyFunction, organizationRepositoryOf } from "./organizationSettings";
import { serverUnavailableProblem } from "./problem";
import type { Organization } from "./session";

export { formatRepositorySlug, githubActionsUrl, githubRepositoryUrl, isMissingSshKeyFunction, organizationRepositoryOf };

const SshPublicKeyResponseSchema = Schema.OptionFromNullOr(Schema.Struct({ publicKey: Schema.String }));
type SshPublicKeyResponse = OrNothing<{ readonly publicKey: string }>;

const sshPublicKeyQuery = makeFunctionReference<"query", Record<string, never>, SshPublicKeyResponse>("keys:sshPublicKey");

const SSH_KEY_UNAVAILABLE = serverUnavailableProblem("organization SSH keys");

const decodeSshPublicKey = (answer: unknown): Result.Result<Option.Option<string>, Error> =>
  Result.map(Schema.decodeUnknownResult(SshPublicKeyResponseSchema)(answer), (maybeDecoded) =>
    Option.filter(
      Option.map(maybeDecoded, ({ publicKey }) => publicKey.trim()),
      (key) => key !== "",
    ),
  );

/** Reads the organization's Ed25519 SSH public key (`keys:sshPublicKey`) from its own Convex server. */
export const useOrganizationSshPublicKey = ({
  organization,
  enabled,
}: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly enabled: boolean;
}): LiveRead<Option.Option<string>> =>
  useDecodedRead(
    useOrganizationQuery(organization, {
      query: sshPublicKeyQuery,
      args: enabled ? {} : "skip",
      unavailable: SSH_KEY_UNAVAILABLE,
    }),
    decodeSshPublicKey,
  );
