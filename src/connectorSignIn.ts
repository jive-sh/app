import { Array as Arr, Option, pipe, Schema } from "effect";
import { decodeFlatSteps, decodeSetupStepPreviews, type FlatSetupStepDescriptor, type SetupStepPreview } from "./connectorFlatSetup";
import { Problem, userError } from "./problem";

const ConnectorInput = pipe(
  Schema.Struct({
    name: Schema.String,
    input: Schema.Union([Schema.TaggedStruct("FreeText", {}), Schema.TaggedStruct("Choice", { options: Schema.Array(Schema.String) })]),
    maybeLabel: Schema.OptionFromOptionalKey(Schema.String),
    maybeDescription: Schema.OptionFromOptionalKey(Schema.String),
    maybeOptional: Schema.OptionFromOptionalKey(Schema.Boolean),
    maybeSecret: Schema.OptionFromOptionalKey(Schema.Boolean),
    maybeFile: Schema.OptionFromOptionalKey(Schema.Boolean),
    maybeMultiline: Schema.OptionFromOptionalKey(Schema.Boolean),
  }),
  Schema.encodeKeys({
    maybeLabel: "label",
    maybeDescription: "description",
    maybeOptional: "optional",
    maybeSecret: "secret",
    maybeFile: "file",
    maybeMultiline: "multiline",
  }),
);
export type ConnectorInput = typeof ConnectorInput.Type;
const Approval = Schema.Union([Schema.Struct({ kind: Schema.Literal("device-code") }), Schema.Struct({ kind: Schema.Literal("oauth-pkce") })]);
const Done = Schema.Struct({ kind: Schema.Literal("done") });
/** How a connector is signed in to: what its form asks, and the steps after it. */
export const ConnectorConnectDeclaration = pipe(
  Schema.Struct({
    inputs: Schema.Array(ConnectorInput),
    steps: Schema.Union([Schema.Tuple([Approval, Done]), Schema.Tuple([Done])]),
    maybeInstructions: Schema.OptionFromOptionalKey(Schema.String),
  }),
  Schema.encodeKeys({ maybeInstructions: "instructions" }),
);
export type ConnectorConnectDeclaration = typeof ConnectorConnectDeclaration.Type;

/** Keep an unfamiliar declaration from disabling the other choices on the same connector. */
export const ConnectOptionSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  description: Schema.String,
  instructions: Schema.optionalKey(Schema.Unknown),
  inputs: Schema.Unknown,
  steps: Schema.Unknown,
  canonicalType: Schema.optionalKey(Schema.String),
  signInHost: Schema.optionalKey(Schema.String),
  deviceCodeHasUserCode: Schema.optionalKey(Schema.Boolean),
  setupSteps: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  flatSteps: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});

export interface SignInOption extends ConnectorConnectDeclaration {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly maybeMethod: Option.Option<string>;
  readonly maybeCanonicalType: Option.Option<string>;
  readonly maybeSignInHost: Option.Option<string>;
  readonly maybeDeviceCodeHasUserCode: Option.Option<boolean>;
  readonly setupSteps: ReadonlyArray<SetupStepPreview>;
  readonly maybeFlatSteps: Option.Option<ReadonlyArray<FlatSetupStepDescriptor>>;
}

const readDeclaration = Schema.decodeUnknownOption(ConnectorConnectDeclaration);
export function signInOptions(input: {
  readonly connectHosts: ReadonlyArray<string>;
  readonly connect: unknown;
  readonly maybeConnectOptions: Option.Option<ReadonlyArray<typeof ConnectOptionSchema.Type>>;
}): ReadonlyArray<SignInOption> {
  if (!input.connectHosts.includes("app")) return [];
  const options = Option.getOrElse(input.maybeConnectOptions, () => []);
  if (options.length === 0) {
    const maybeConnect = readDeclaration(input.connect);
    return Option.toArray(
      Option.map(maybeConnect, (declaration) => ({
        ...declaration,
        id: "default",
        label: connectionTypeLabel({ connectHosts: input.connectHosts, maybeConnect }),
        description: "",
        maybeMethod: Option.none<string>(),
        maybeCanonicalType: Option.none<string>(),
        maybeSignInHost: Option.none<string>(),
        maybeDeviceCodeHasUserCode: Option.none<boolean>(),
        setupSteps: [],
        maybeFlatSteps: Option.none<ReadonlyArray<FlatSetupStepDescriptor>>(),
      })),
    );
  }
  return Arr.getSomes(
    options.map((option) =>
      Option.map(readDeclaration(option), (declaration) => {
        const implicit = options.length === 1 && option.id === "default";
        const useDerivedLabel = implicit && (option.label.trim() === "" || option.label === "Default");
        return {
          ...declaration,
          id: option.id,
          description: option.description,
          label: useDerivedLabel ? connectionTypeLabel({ connectHosts: input.connectHosts, maybeConnect: Option.some(declaration) }) : option.label,
          maybeMethod: implicit ? Option.none<string>() : Option.some(option.id),
          maybeCanonicalType: Option.fromUndefinedOr(option.canonicalType),
          maybeSignInHost: Option.fromUndefinedOr(option.signInHost),
          maybeDeviceCodeHasUserCode: Option.fromUndefinedOr(option.deviceCodeHasUserCode),
          setupSteps: Option.match(Option.fromUndefinedOr(option.setupSteps), { onNone: () => [], onSome: decodeSetupStepPreviews }),
          maybeFlatSteps: Option.flatMap(Option.fromUndefinedOr(option.flatSteps), decodeFlatSteps),
        };
      }),
    ),
  );
}

export const accountSignIn = (options: ReadonlyArray<SignInOption>, maybeMethod: Option.Option<string>) =>
  options.length === 1 ? Arr.head(options) : Arr.findFirst(options, ({ id }) => Option.contains(maybeMethod, id));

const timing = { expiresAt: Schema.Number, pollAfterMs: Schema.Number };
/** The person types a code on the outside system's page. Some systems give a link that fills it in. */
const DeviceCodeStep = pipe(
  Schema.Struct({
    ...timing,
    kind: Schema.Literal("device-code"),
    verificationUrl: Schema.String,
    maybeFilledUrl: Schema.OptionFromOptionalKey(Schema.String),
    userCode: Schema.String,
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
export const readSignInReply = Schema.decodeUnknownSync(SignInReply);

const isSafe = ({ protocol, hostname, username, password }: URL): boolean => protocol === "https:" && hostname !== "" && username === "" && password === "";

export function connectorApprovalUrl(step: WaitingForConnector["step"]): string {
  const address = step.kind === "oauth-pkce" ? step.authorizationUrl : Option.getOrElse(step.maybeFilledUrl, () => step.verificationUrl);
  const maybeUrl = Option.liftThrowable((text: string) => new URL(text))(address);
  if (!Option.exists(maybeUrl, isSafe)) {
    throw new Problem({
      why: "The connector’s approval link isn’t a valid HTTPS address.",
      recoveryAction: "Start the sign-in again, or check the connector configuration.",
    });
  }
  return address;
}

/** What a field holds, none while it is empty or names no choice of the field's. */
const getInput = ({ input }: ConnectorInput, maybeTyped: Option.Option<string>): Option.Option<string> =>
  input._tag === "Choice"
    ? Option.filter(maybeTyped, (choice) => input.options.includes(choice))
    : pipe(
        maybeTyped,
        Option.map((text) => text.trim()),
        Option.filter((text) => text !== ""),
      );

/** An empty optional field is absent from the request. A supplied choice must still be one the connector offered. */
export function getConnectorInputs(fields: ReadonlyArray<ConnectorInput>, values: ReadonlyMap<string, string>): Option.Option<Record<string, string>> {
  const inputs = new Map<string, string>();
  for (const field of fields) {
    const maybeTyped = Option.fromUndefinedOr(values.get(field.name));
    if (Option.contains(field.maybeOptional, true) && !Option.exists(maybeTyped, (text) => text.trim() !== "")) continue;
    const maybeValue = getInput(field, maybeTyped);
    if (Option.isNone(maybeValue)) return Option.none();
    inputs.set(field.name, maybeValue.value);
  }
  return Option.some(Object.fromEntries(inputs));
}

/** A completed sign-in names its connection `<mount>:<connection>`; the connector's functions take the second part. None for another mount's. */
export const getConnectionOf = ({ mount, connectionId }: { readonly mount: string; readonly connectionId: string }): Option.Option<string> =>
  connectionId.startsWith(`${mount}:`) ? Option.some(connectionId.slice(mount.length + 1)) : Option.none();

export const connectorLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");

export const connectorInputLabel = ({ name, maybeLabel }: ConnectorInput) => Option.getOrElse(maybeLabel, () => connectorLabel(name));

/**
 * Human-readable label for how a connector connects, derived strictly from its declared `connect` flow and `connectHosts`.
 */
export function connectionTypeLabel(input: {
  readonly maybeConnect: Option.Option<ConnectorConnectDeclaration>;
  readonly connectHosts: ReadonlyArray<string>;
}): string {
  if (!input.connectHosts.includes("app")) {
    return input.connectHosts.includes("extension") ? "Browser extension" : "External sign-in";
  }
  return Option.match(input.maybeConnect, {
    onNone: () => "Unavailable",
    onSome: ({ inputs, steps }) => {
      const first = steps[0];
      if (first.kind === "device-code") return "Device code";
      if (first.kind === "oauth-pkce") return "OAuth redirect";
      return inputs.length > 0 ? "Credentials" : "Direct sign-in";
    },
  });
}

/**
 * What a refused sign-in says, by the reason the organization's server gives. A reason this app doesn't know is shown in the
 * server's own words, never replaced by a cause made up here.
 */
export function getRefusalText(reason: string, name: string): string {
  switch (reason) {
    case "expired":
    case "This connector sign-in expired. Start it again.":
      return userError(`${name} sign-in expired.`, "This sign-in can’t be continued.", `Select Connect ${name} to start a new one.`);
    case "denied":
      return userError(`${name} sign-in was denied.`, `Access wasn’t approved on ${name}.`, `Select Connect ${name} and approve the request to connect.`);
    case "Only an owner of this organization may connect it.":
      return userError(
        `Couldn’t connect ${name}.`,
        "Only organization owners can connect accounts here.",
        "Ask an organization owner to connect this account.",
      );
    case "additional accounts are unavailable until activated for this organization":
      return userError(
        `Couldn’t connect another ${name} account.`,
        "Additional accounts aren’t enabled for this organization yet.",
        "Use the existing connected account or enable additional accounts for this organization.",
      );
  }
  if (reason.includes("couldn't start authorization")) {
    return userError(`Couldn’t start ${name} sign-in.`, `${name} didn’t return an authorization code.`, "Try again in a moment.");
  }
  return userError(`Couldn’t connect ${name}.`, reason, "Try again.");
}
