import { api } from "@jive-sh/server-client";
import { Option, pipe, Schema } from "effect";
import type { FunctionReturnType } from "./convex/functions";
import { server, signedInToken } from "./session";

/** Who Git says made a commit, none for a part the account hasn't set. */
export interface GitIdentity {
  readonly maybeUsername: Option.Option<string>;
  readonly maybeEmail: Option.Option<string>;
}

export const readGitIdentity = (answer: FunctionReturnType<typeof api.accounts.gitIdentity>): GitIdentity => ({
  maybeUsername: Option.fromNullOr(answer.gitUsername),
  maybeEmail: Option.fromNullOr(answer.gitEmail),
});

/** A part that is sent is set, or cleared with null. One that isn't sent stays as it is. */
const UsernameChange = pipe(Schema.Struct({ maybeUsername: Schema.OptionFromNullOr(Schema.String) }), Schema.encodeKeys({ maybeUsername: "gitUsername" }));
const EmailChange = pipe(Schema.Struct({ maybeEmail: Schema.OptionFromNullOr(Schema.String) }), Schema.encodeKeys({ maybeEmail: "gitEmail" }));

/** Saves the parts that differ from `before`. */
export async function saveGitIdentity({ before, after }: { readonly before: GitIdentity; readonly after: GitIdentity }): Promise<void> {
  const isSame = Option.makeEquivalence<string>((left, right) => left === right);
  await server.mutation(api.accounts.setGitIdentity, {
    sessionToken: await signedInToken(),
    ...(isSame(before.maybeUsername, after.maybeUsername) ? {} : Schema.encodeSync(UsernameChange)(after)),
    ...(isSame(before.maybeEmail, after.maybeEmail) ? {} : Schema.encodeSync(EmailChange)(after)),
  });
}
