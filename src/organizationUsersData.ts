import { api } from "@jive-sh/server-client";
import { Option, pipe, Schema } from "effect";
import { makeFunctionReference, type OrNothing } from "./convex/functions";
import { useDecodedRead, useLiveQuery, useSessionToken, whenSignedIn } from "./liveQueries";
import { server, signedInToken } from "./session";

const RoleSchema = Schema.Literals(["owner", "member"]);
export type Role = typeof RoleSchema.Type;

const ListedUser = pipe(
  Schema.Struct({
    maybeAccountId: Schema.OptionFromOptionalKey(Schema.String),
    username: Schema.String,
    role: RoleSchema,
    you: Schema.Boolean,
  }),
  Schema.encodeKeys({ maybeAccountId: "accountId" }),
);

const ListedUsers = Schema.Struct({
  role: RoleSchema,
  users: Schema.Array(ListedUser),
});

const AddedUser = Schema.Struct({
  accountId: Schema.String,
  username: Schema.String,
});

export type OrganizationUser = typeof ListedUser.Type;
export type OrganizationUsers = typeof ListedUsers.Type;
export type AddedOrganizationUser = typeof AddedUser.Type;

const listMemberships = makeFunctionReference<"query", { sessionToken: string; name: string }, typeof ListedUsers.Encoded>("organizationMemberships:list");
const addMembership = makeFunctionReference<"mutation", { sessionToken: string; name: string; username: string; role: Role }, OrNothing<AddedOrganizationUser>>(
  "organizationMemberships:add",
);

const readUsers = Schema.decodeUnknownResult(ListedUsers);
const readAddedUser = Schema.decodeUnknownOption(AddedUser);

export const useOrganizationUsers = (name: string) =>
  useDecodedRead(
    useLiveQuery(
      listMemberships,
      whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken, name })),
    ),
    readUsers,
  );

export async function addUser(input: { readonly name: string; readonly username: string; readonly role: Role }): Promise<Option.Option<AddedOrganizationUser>> {
  return Option.flatMap(Option.fromNullOr(await server.mutation(addMembership, { sessionToken: await signedInToken(), ...input })), readAddedUser);
}

export async function setUserRole(input: { readonly name: string; readonly username: string; readonly role: Role }): Promise<void> {
  await server.mutation(api.organizationMemberships.setRole, { sessionToken: await signedInToken(), ...input });
}

export async function removeUser(input: { readonly name: string; readonly username: string }): Promise<void> {
  await server.mutation(api.organizationMemberships.remove, { sessionToken: await signedInToken(), ...input });
}
