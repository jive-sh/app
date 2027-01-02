import { Option, Schema } from "effect";

/** What a preview serves at `/preview-client.json`: the client of `@jive-sh/server` it was built with, which names its server. */
const PreviewClient = Schema.fromJsonString(Schema.Struct({ client: Schema.String, isOfSameBranch: Schema.Boolean }));

/**
 * Why nobody can sign in on a preview, none for one with a server of its own. Throws for anything but that file, such as the
 * page EAS Hosting answers with for a file that isn't there, so that a preview that can't say is tested, not skipped.
 */
export function reasonNobodyCanSignIn(served: string): Option.Option<string> {
  const { client, isOfSameBranch } = Schema.decodeUnknownSync(PreviewClient)(served);
  if (isOfSameBranch) return Option.none();
  return Option.some(
    `This preview was built with ${client}, which names production's server, and a passkey for jive.sh works only on jive.sh. ` +
      "To test signing in, open a pull request in jive-sh/server from a branch of the same name, and then push a commit here.",
  );
}
