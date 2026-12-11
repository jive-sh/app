import { api } from "@jive-sh/server-client";
import { makeFunctionReference, type FunctionReturnType } from "convex/server";
import { organizationServerOf } from "./organizationConnectorsData";
import { Problem } from "./problem";
import { server } from "./server";
import { signedInToken, type Organization } from "./session";

export type RequiredResource = FunctionReturnType<typeof api.organizations.requiredResources>[number];
export type RequiredResourceChoice = { readonly id: string; readonly name: string; readonly defaultBranch: string };

const choices = makeFunctionReference<"action", { resource: string; connection: string },
  { status: "listed"; repositories: Array<RequiredResourceChoice> } | { status: "refused"; reason: string }>("connectors:repositoryChoices");

export async function listRequiredResourceChoices(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly resource: string;
  readonly connection: string;
}) {
  const client = organizationServerOf(input.organization);
  if (client === undefined) throw new Problem("The organization server is unavailable.");
  return await client.action(choices, { resource: input.resource, connection: input.connection });
}

export async function chooseRequiredResource(input: { readonly organization: string; readonly resource: string; readonly connection: string; readonly instance: string }) {
  return await server.action(api.organizations.chooseRequiredResource, {
    sessionToken: await signedInToken(), name: input.organization, resource: input.resource, connection: input.connection, instance: input.instance,
  });
}
