import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { server, signedInToken } from "./session";

export type OrganizationUsers = FunctionReturnType<typeof api.organizationMemberships.list>;
export type OrganizationUser = OrganizationUsers["users"][number];
export type Role = OrganizationUsers["role"];

export const loadUsers = async (name: string, reads = server): Promise<OrganizationUsers> =>
  await reads.query(api.organizationMemberships.list, { sessionToken: await signedInToken(), name });

export async function addUser(input: { readonly name: string; readonly username: string; readonly role: Role }): Promise<void> {
  await server.mutation(api.organizationMemberships.add, { sessionToken: await signedInToken(), ...input });
}

export async function setUserRole(input: { readonly name: string; readonly username: string; readonly role: Role }): Promise<void> {
  await server.mutation(api.organizationMemberships.setRole, { sessionToken: await signedInToken(), ...input });
}

export async function removeUser(input: { readonly name: string; readonly username: string }): Promise<void> {
  await server.mutation(api.organizationMemberships.remove, { sessionToken: await signedInToken(), ...input });
}
