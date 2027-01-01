import { expect, test } from "bun:test";
import { Array as Arr, Option, Schema } from "effect";
import {
  accountSignIn,
  signInOptions,
  connectionTypeLabel,
  connectorApprovalUrl,
  getConnectionOf,
  getConnectorInputs,
  getRefusalText,
  readSignInReply,
  ConnectorConnectDeclaration,
  connectorInputLabel,
  type WaitingForConnector,
} from "./connectorSignIn";

const readDeclaration = Schema.decodeUnknownSync(ConnectorConnectDeclaration);
const device = { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] } as const;
const personal = { ...device, id: "personal-account", label: "Personal account", description: "Use your account" };
const installed = {
  id: "jive-app",
  label: "Jive GitHub App",
  description: "Install for an organization",
  inputs: [{ name: "organization", input: { _tag: "FreeText" } }],
  steps: [{ kind: "done" }],
} as const;

test("prefer declared methods, omit unsupported flows, and match accounts by id", () => {
  const input = {
    connectHosts: ["app"],
    connect: device,
    maybeConnectOptions: Option.some([personal, { ...installed, id: "future", steps: [{ kind: "future" }] }, installed]),
  };
  const options = signInOptions(input);
  expect(options.map(({ label, maybeMethod }) => ({ label, maybeMethod }))).toEqual([
    { label: personal.label, maybeMethod: Option.some(personal.id) },
    { label: installed.label, maybeMethod: Option.some(installed.id) },
  ]);
  expect(Option.map(accountSignIn(options, Option.some(installed.id)), ({ inputs }) => inputs)).toEqual(Option.some(readDeclaration(installed).inputs));
  expect(accountSignIn(options, Option.none())).toEqual(Option.none());
  expect(accountSignIn(options, Option.some("removed"))).toEqual(Option.none());
  expect(signInOptions({ ...input, connectHosts: ["extension"] })).toEqual([]);
});

test("legacy and default flows omit method, while a single named option retains it", () => {
  const legacy = { connectHosts: ["app"], connect: device };
  const extraDefaults = {
    maybeCanonicalType: Option.none<string>(),
    maybeSignInHost: Option.none<string>(),
    maybeDeviceCodeHasUserCode: Option.none<boolean>(),
    setupSteps: [],
    maybeFlatSteps: Option.none(),
  };
  const expected = [{ ...readDeclaration(device), id: "default", label: "Device code", description: "", maybeMethod: Option.none<string>(), ...extraDefaults }];
  expect(signInOptions({ ...legacy, maybeConnectOptions: Option.none() })).toEqual(expected);
  expect(signInOptions({ ...legacy, maybeConnectOptions: Option.some([]) })).toEqual(expected);
  expect(signInOptions({ ...legacy, maybeConnectOptions: Option.some([{ ...device, id: "default", label: "Default", description: "" }]) })).toEqual(expected);
  const named = { ...personal, ...readDeclaration(personal), maybeMethod: Option.some(personal.id), ...extraDefaults };
  expect(signInOptions({ ...legacy, maybeConnectOptions: Option.some([personal]) })).toEqual([named]);
});

test("decodes Layer 3 flat setup metadata on connectOptions", () => {
  const rich = {
    ...device,
    id: "account",
    label: "Account (device sign-in)",
    description: "Sign in with your account.",
    canonicalType: "account",
    signInHost: "npmjs.com",
    deviceCodeHasUserCode: false,
    setupSteps: [{ _tag: "OrganizationPasskey", step: "passkey", rpId: "www.npmjs.com" }],
    flatSteps: [
      { id: "connection-type", kind: "connection-type", title: "Choose connection type", doneTitle: "Connection type" },
      { id: "permissions", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" },
    ],
  };
  const options = signInOptions({ connectHosts: ["app"], connect: device, maybeConnectOptions: Option.some([rich]) });
  expect(options).toHaveLength(1);
  const first = Option.getOrThrow(Arr.head(options));
  expect(first.maybeCanonicalType).toEqual(Option.some("account"));
  expect(first.maybeSignInHost).toEqual(Option.some("npmjs.com"));
  expect(first.maybeDeviceCodeHasUserCode).toEqual(Option.some(false));
  expect(first.setupSteps).toEqual([{ _tag: "OrganizationPasskey", step: "passkey", maybeRpId: Option.some("www.npmjs.com") }]);
  expect(Option.map(first.maybeFlatSteps, (steps) => steps.map(({ kind }) => kind))).toEqual(Option.some(["connection-type", "permissions"]));
});

const timing = { expiresAt: 10_000, pollAfterMs: 250 };
const { inputs: fields } = readDeclaration({
  inputs: [
    { name: "Account", input: { _tag: "FreeText" } },
    { name: "Region", input: { _tag: "Choice", options: ["Toronto", "London"] } },
  ],
  steps: [{ kind: "done" }],
});
/** A step as the organization's server sends it. */
const stepOf = (step: object): WaitingForConnector["step"] => {
  const reply = readSignInReply({ status: "waiting", requestId: "r", step: { ...timing, ...step } });
  if (reply.status !== "waiting") throw new Error("It doesn't wait");
  return reply.step;
};

test("collect only the declaration's required inputs and choices", () => {
  expect(
    getConnectorInputs(
      fields,
      new Map([
        ["Account", "  Studio  "],
        ["Region", "Toronto"],
        ["Unlisted", "ignored"],
      ]),
    ),
  ).toEqual(Option.some({ Account: "Studio", Region: "Toronto" }));
  expect(
    getConnectorInputs(
      fields,
      new Map([
        ["Account", "Studio"],
        ["Region", "Paris"],
      ]),
    ),
  ).toEqual(Option.none());
  expect(
    getConnectorInputs(
      fields,
      new Map([
        ["Account", "  "],
        ["Region", "Toronto"],
      ]),
    ),
  ).toEqual(Option.none());
  expect(getConnectorInputs([], new Map())).toEqual(Option.some({}));
});

test("reads optional setup metadata and omits only empty optional fields", () => {
  const declaration = readDeclaration({
    instructions: "Generate a key.",
    inputs: [
      { name: "api-key", input: { _tag: "FreeText" }, label: "API key", description: "Paste the key.", secret: true, file: true, multiline: true },
      { name: "project-name", input: { _tag: "FreeText" }, optional: true },
      { name: "region", input: { _tag: "Choice", options: ["Toronto"] }, optional: true },
    ],
    steps: [{ kind: "done" }],
  });
  const { inputs } = declaration;
  expect(declaration.maybeInstructions).toEqual(Option.some("Generate a key."));
  expect(inputs.map(connectorInputLabel)).toEqual(["API key", "Project name", "Region"]);
  expect(Option.getOrThrow(Arr.head(inputs))).toMatchObject({
    maybeDescription: Option.some("Paste the key."),
    maybeSecret: Option.some(true),
    maybeFile: Option.some(true),
    maybeMultiline: Option.some(true),
  });
  const values = new Map([["api-key", "abc"]]);
  expect(getConnectorInputs(inputs, new Map())).toEqual(Option.none());
  expect(getConnectorInputs(inputs, values)).toEqual(Option.some({ "api-key": "abc" }));
  values.set("project-name", "  ");
  values.set("region", "");
  expect(getConnectorInputs(inputs, values)).toEqual(Option.some({ "api-key": "abc" }));
  values.set("region", "Paris");
  expect(getConnectorInputs(inputs, values)).toEqual(Option.none());
  values.set("region", "Toronto");
  expect(getConnectorInputs(inputs, values)).toEqual(Option.some({ "api-key": "abc", region: "Toronto" }));
});

test("prefer a prefilled device link and accept a server-issued OAuth link", () => {
  const device = { kind: "device-code", verificationUrl: "https://example.com/device", userCode: "TEST-CODE" };
  expect(connectorApprovalUrl(stepOf(device))).toBe(device.verificationUrl);
  expect(connectorApprovalUrl(stepOf({ ...device, verificationUrlComplete: "https://example.com/device?code=TEST-CODE" }))).toBe(
    "https://example.com/device?code=TEST-CODE",
  );
  expect(connectorApprovalUrl(stepOf({ kind: "oauth-pkce", authorizationUrl: "https://example.com/approve" }))).toBe("https://example.com/approve");
});

test.each([
  "http://example.com/approve",
  "javascript:void(0)",
  "https://somebody@example.com/approve",
  "https://:secret@example.com/approve",
  "not an address",
])("reject an invalid approval URL %s", (authorizationUrl) => {
  expect(() => connectorApprovalUrl(stepOf({ kind: "oauth-pkce", authorizationUrl }))).toThrow(/valid HTTPS address/i);
});

test.each([
  { name: "the connector's own connection id", mount: "gitHostGithub", connectionId: "gitHostGithub:k57abc", maybeConnection: Option.some("k57abc") },
  { name: "another connector's connection", mount: "gitHostGithub", connectionId: "packageRegistryNpm:k57abc", maybeConnection: Option.none() },
  { name: "a mount that is only a prefix", mount: "gitHost", connectionId: "gitHostGithub:k57abc", maybeConnection: Option.none() },
])("a completed sign-in's connection: $name", ({ mount, connectionId, maybeConnection }) => {
  expect(getConnectionOf({ mount, connectionId })).toEqual(maybeConnection);
});

test.each([
  {
    name: "device code in app",
    connectHosts: ["app"],
    maybeConnect: Option.some(readDeclaration(device)),
    label: "Device code",
  },
  {
    name: "oauth redirect in app",
    connectHosts: ["app"],
    maybeConnect: Option.some(readDeclaration({ inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] })),
    label: "OAuth redirect",
  },
  {
    name: "credential input in app",
    connectHosts: ["app"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ maybeInstructions: Option.none(), inputs: fields, steps: [{ kind: "done" }] }),
    label: "Credentials",
  },
  {
    name: "direct sign-in in app",
    connectHosts: ["app"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ maybeInstructions: Option.none(), inputs: [], steps: [{ kind: "done" }] }),
    label: "Direct sign-in",
  },
  {
    name: "extension-only connector",
    connectHosts: ["extension"],
    maybeConnect: Option.some(readDeclaration(device)),
    label: "Browser extension",
  },
  {
    name: "external connector without app or extension host",
    connectHosts: [],
    maybeConnect: Option.none<ConnectorConnectDeclaration>(),
    label: "External sign-in",
  },
  {
    name: "connector without connect declaration",
    connectHosts: ["app"],
    maybeConnect: Option.none<ConnectorConnectDeclaration>(),
    label: "Unavailable",
  },
])("derive connection type label generically for $name", ({ connectHosts, maybeConnect, label }) => {
  expect(connectionTypeLabel({ connectHosts, maybeConnect })).toBe(label);
});

test.each([
  {
    reason: "This connector sign-in expired. Start it again.",
    says: "npm sign-in expired. This sign-in can’t be continued. Select Connect npm to start a new one.",
  },
  {
    reason: "Only an owner of this organization may connect it.",
    says: "Couldn’t connect npm. Only organization owners can connect accounts here. Ask an organization owner to connect this account.",
  },
  { reason: "npm is closed for maintenance", says: "Couldn’t connect npm. npm is closed for maintenance. Try again." },
])("a sign-in refused with $reason says so, and blames nothing else", ({ reason, says }) => {
  expect(getRefusalText(reason, "npm")).toBe(says);
});
