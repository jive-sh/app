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
  input.connectionId.startsWith(`${input.mount}:`) ? input.connectionId.slice(input.mount.length + 1) : undefined;

export const connectorLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");
