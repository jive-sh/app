import { Option, pipe, Schema } from "effect";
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

const timing = { expiresAt: Schema.Number, pollAfterMs: Schema.Number };
/** The person types a code on the outside system's page. Some systems give a link that fills it in. */
const DeviceCodeStep = pipe(
  Schema.Struct({
    ...timing, kind: Schema.Literal("device-code"), verificationUrl: Schema.String, maybeFilledUrl: Schema.OptionFromOptionalKey(Schema.String), userCode: Schema.String,
  }),
  Schema.encodeKeys({ maybeFilledUrl: "verificationUrlComplete" }),
);
const RedirectStep = Schema.Struct({ ...timing, kind: Schema.Literal("oauth-pkce"), authorizationUrl: Schema.String });
const Waiting = Schema.Struct({ status: Schema.Literal("waiting"), requestId: Schema.String, step: Schema.Union([DeviceCodeStep, RedirectStep]) });
const SignInReply = Schema.Union([
  Waiting,
  Schema.Struct({ status: Schema.Literal("completed"), step: Schema.Struct({ kind: Schema.Literal("done"), connectionId: Schema.String }) }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: Schema.String }),
]);

/** A sign-in that waits for the person to approve it at the outside system. */
export type WaitingForConnector = typeof Waiting.Type;
export type ConnectorSignInReply = typeof SignInReply.Type;
/** The same as the organization's server answers it. */
export type ConnectorSignInResult = typeof SignInReply.Encoded;
export const readSignInReply = Schema.decodeUnknownSync(SignInReply);

const isSafe = ({ protocol, hostname, username, password }: URL): boolean => protocol === "https:" && hostname !== "" && username === "" && password === "";

export function connectorApprovalUrl(step: WaitingForConnector["step"]): string {
  const address = step.kind === "oauth-pkce" ? step.authorizationUrl : Option.getOrElse(step.maybeFilledUrl, () => step.verificationUrl);
  const maybeUrl = Option.liftThrowable((text: string) => new URL(text))(address);
  if (!Option.exists(maybeUrl, isSafe)) throw new Problem("Invalid address");
  return address;
}

/** What a field holds, none while it is empty or names no choice of the field's. */
const getInput = ({ input }: ConnectorInput, maybeTyped: Option.Option<string>): Option.Option<string> =>
  input._tag === "Choice"
    ? Option.filter(maybeTyped, (choice) => input.options.includes(choice))
    : pipe(maybeTyped, Option.map((text) => text.trim()), Option.filter((text) => text !== ""));

/** Every field's value by its name, none while one is missing. */
export const getConnectorInputs = (fields: ReadonlyArray<ConnectorInput>, values: ReadonlyMap<string, string>): Option.Option<Record<string, string>> =>
  Option.map(
    Option.all(fields.map((field) => Option.map(getInput(field, Option.fromUndefinedOr(values.get(field.name))), (value) => [field.name, value] as const))),
    Object.fromEntries,
  );

/** A completed sign-in names its connection `<mount>:<connection>`; the connector's functions take the second part. None for another mount's. */
export const getConnectionOf = ({ mount, connectionId }: { readonly mount: string; readonly connectionId: string }): Option.Option<string> =>
  connectionId.startsWith(`${mount}:`) ? Option.some(connectionId.slice(mount.length + 1)) : Option.none();

export const connectorLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");
