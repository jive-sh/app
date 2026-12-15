import type { RequestedResource } from "./connectorResources";
import { Problem } from "./problem";

export type ConnectorInput = {
  readonly name: string;
  readonly input: { readonly _tag: "FreeText" } | { readonly _tag: "Choice"; readonly options: ReadonlyArray<string> };
};
type Approval = { readonly kind: "device-code" } | { readonly kind: "oauth-pkce" };
export interface ConnectorConnectDeclaration {
  readonly inputs: ReadonlyArray<ConnectorInput>;
  readonly steps: readonly [Approval, { readonly kind: "done" }] | readonly [{ readonly kind: "done" }];
}

const registrationInput = "registerOrganizationSshKey";

export type RegistrationChoice =
  | { readonly status: "notRequested" }
  | { readonly status: "unavailable" }
  | { readonly status: "available"; readonly approval: string };

/** The optional Git host choice is never a free-form field or a resource grant. */
export function connectorForm(input: {
  readonly declaration: ConnectorConnectDeclaration;
  readonly requested: ReadonlyArray<RequestedResource>;
}): { readonly fields: ReadonlyArray<ConnectorInput>; readonly registration: RegistrationChoice } {
  const { inputs } = input.declaration;
  const fields = inputs.filter(({ name }) => name !== registrationInput);
  if (!input.requested.some(({ provider, resourceType }) => provider === "git-host" && resourceType === "repository")) {
    return { fields, registration: { status: "notRequested" } };
  }
  const choice = inputs.find(({ name }) => name === registrationInput)?.input;
  if (input.declaration.steps[0].kind !== "device-code" || inputs.length !== fields.length + 1 ||
      choice?._tag !== "Choice" || !Array.isArray(choice.options) || choice.options.length !== 2 ||
      choice.options[0] !== "No" || typeof choice.options[1] !== "string" ||
      !choice.options[1].trim() || choice.options[1].trim().toLowerCase() === "no") {
    return { fields, registration: { status: "unavailable" } };
  }
  return { fields, registration: { status: "available", approval: choice.options[1] } };
}

export function signInInputs(input: {
  readonly form: ReturnType<typeof connectorForm>;
  readonly values: ReadonlyMap<string, string>;
  readonly register: boolean;
}) {
  const { fields, registration } = input.form;
  const inputs = connectorInputs(fields, input.values);
  if (!input.register || inputs === undefined) return inputs;
  if (registration.status !== "available") return undefined;
  return { ...inputs, [registrationInput]: registration.approval };
}

export function signInRefusal({ reason, name }: { readonly reason: string; readonly name: string }): string {
  if (reason === "The selected connector account did not match.") {
    return `Different ${name} account. Start again with the selected account.`;
  }
  if (reason === "Connected, but another account already uses this organization key. SSH is unavailable.") {
    return "Connected. Another account uses this organization’s key. SSH is unavailable.";
  }
  if (reason === "Connected, but organization SSH registration could not be confirmed.") {
    return `Connected. SSH registration unconfirmed. Check authentication and signing on ${name} before retrying.`;
  }
  if (reason === "Organization SSH registration requires a current owner, a provisioned key and repositories.") {
    return "Registration requires a current owner, an organization key and repository access.";
  }
  if (reason === "This connector sign-in is unavailable.") return "Sign-in unavailable. Start again.";
  if (reason === "expired" || reason === "This connector sign-in expired. Start it again.") return "Expired";
  if (reason === "denied" || reason.endsWith(" authorization was declined.")) return "Approval declined";
  if (reason === "Only an owner of this organization may connect it.") return "Owners only";
  if (reason === "additional accounts are unavailable until activated for this organization") return "Additional accounts aren’t enabled for this organization";
  if (reason.includes("couldn't start authorization")) return `Couldn’t start ${name} sign-in. Try again.`;
  if (reason.includes("sign-in is already in progress")) return "Sign-in in progress. Wait for the code to expire before retrying.";
  return "Not allowed";
}

type Timing = { readonly expiresAt: number; readonly pollAfterMs: number };
export type WaitingForConnector = {
  readonly status: "waiting";
  readonly requestId: string;
  readonly step: Timing & (
    | { readonly kind: "device-code"; readonly verificationUrl: string; readonly verificationUrlComplete?: string; readonly userCode: string }
    | { readonly kind: "oauth-pkce"; readonly authorizationUrl: string }
  );
};
export type ConnectorSignInResult = WaitingForConnector
  | { readonly status: "completed"; readonly step: { readonly kind: "done"; readonly connectionId: string } }
  | { readonly status: "refused"; readonly reason: string };

export function connectorApprovalUrl(step: WaitingForConnector["step"]): string {
  const address = step.kind === "oauth-pkce" ? step.authorizationUrl : step.verificationUrlComplete ?? step.verificationUrl;
  try {
    const url = new URL(address);
    if (url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "") return address;
  } catch {}
  throw new Problem("Invalid address");
}

export function connectorInputs(fields: ReadonlyArray<ConnectorInput>, values: ReadonlyMap<string, string>): Record<string, string> | undefined {
  const entries = fields.map(({ name, input }) => {
    const value = values.get(name);
    return { name, value: input._tag === "Choice" ? (value !== undefined && input.options.includes(value) ? value : undefined) : value?.trim() || undefined };
  });
  const inputs: Array<readonly [string, string]> = [];
  for (const { name, value } of entries) {
    if (value === undefined) return undefined;
    inputs.push([name, value]);
  }
  return Object.fromEntries(inputs);
}

/** A completed sign-in names its connection `<mount>:<connection>`; the connector's functions take the second part. */
export const connectionOf = (input: { readonly mount: string; readonly connectionId: string }): string | undefined =>
  input.mount !== "" && input.connectionId.startsWith(`${input.mount}:`) && input.connectionId.length > input.mount.length + 1
    ? input.connectionId.slice(input.mount.length + 1) : undefined;

export const connectorLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");
