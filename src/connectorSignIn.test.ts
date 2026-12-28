import { expect, test } from "bun:test";
import { Option } from "effect";
import {
  connectionTypeLabel,
  connectorApprovalUrl,
  getConnectionOf,
  getConnectorInputs,
  readSignInReply,
  type ConnectorConnectDeclaration,
  type ConnectorInput,
  type WaitingForConnector,
} from "./connectorSignIn";

const timing = { expiresAt: 10_000, pollAfterMs: 250 };
const fields: ReadonlyArray<ConnectorInput> = [
  { name: "Account", input: { _tag: "FreeText" } },
  { name: "Region", input: { _tag: "Choice", options: ["Toronto", "London"] } },
];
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
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] }),
    label: "Device code",
  },
  {
    name: "oauth redirect in app",
    connectHosts: ["app"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ inputs: [], steps: [{ kind: "oauth-pkce" }, { kind: "done" }] }),
    label: "OAuth redirect",
  },
  {
    name: "credential input in app",
    connectHosts: ["app"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ inputs: fields, steps: [{ kind: "done" }] }),
    label: "Credentials",
  },
  {
    name: "direct sign-in in app",
    connectHosts: ["app"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ inputs: [], steps: [{ kind: "done" }] }),
    label: "Direct sign-in",
  },
  {
    name: "extension-only connector",
    connectHosts: ["extension"],
    maybeConnect: Option.some<ConnectorConnectDeclaration>({ inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] }),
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
