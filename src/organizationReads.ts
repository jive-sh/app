import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { server, signedInToken } from "./session";

export type Connector = FunctionReturnType<typeof api.organizations.connectors>[number];
export type RepositoryName = Extract<Connector, { kind: "github" }>["resources"]["repositories"][number];
export type Workflows = FunctionReturnType<typeof api.organizations.workflows>;
export type WorkflowSummary = Extract<Workflows, { status: "read" }>["workflows"][number];
export type Billing = FunctionReturnType<typeof api.organizations.billing>;
export type MeasuredUsage = Extract<Extract<Billing, { hosting: "managed" }>["usage"], { status: "measured" }>;
export type BillingLine = MeasuredUsage["lines"][number];

/** The organization's connectors, always GitHub, npm and Convex, and the resources each one holds. */
export const loadConnectors = async (name: string, reads = server): Promise<ReadonlyArray<Connector>> => await reads.query(api.organizations.connectors, { sessionToken: await signedInToken(), name });

/** The workflows installed on the organization's server and what each one's tasks are doing. */
export const loadWorkflows = async (name: string): Promise<Workflows> => await server.action(api.organizations.workflows, { sessionToken: await signedInToken(), name });

export const loadBilling = async (name: string): Promise<Billing> => await server.action(api.organizations.billing, { sessionToken: await signedInToken(), name });
