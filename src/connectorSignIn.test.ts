import { expect, test } from "bun:test";
import { connectionOf, connectorApprovalUrl, connectorInputs, type ConnectorInput } from "./connectorSignIn";

const timing = { expiresAt: 10_000, pollAfterMs: 250 };
const fields: ReadonlyArray<ConnectorInput> = [
  { name: "Account", input: { _tag: "FreeText" } },
  { name: "Region", input: { _tag: "Choice", options: ["Toronto", "London"] } },
];

test("collect only the declaration's required inputs and choices", () => {
  expect(connectorInputs(fields, new Map([["Account", "  Studio  "], ["Region", "Toronto"], ["Unlisted", "ignored"]])))
    .toEqual({ Account: "Studio", Region: "Toronto" });
  expect(connectorInputs(fields, new Map([["Account", "Studio"], ["Region", "Paris"]]))).toBeUndefined();
  expect(connectorInputs(fields, new Map([["Account", "  "], ["Region", "Toronto"]]))).toBeUndefined();
  expect(connectorInputs([], new Map())).toEqual({});
});

test("prefer a prefilled device link and accept a server-issued OAuth link", () => {
  const device = { ...timing, kind: "device-code", verificationUrl: "https://example.com/device", userCode: "TEST-CODE" } as const;
  expect(connectorApprovalUrl(device)).toBe(device.verificationUrl);
  expect(connectorApprovalUrl({ ...device, verificationUrlComplete: "https://example.com/device?code=TEST-CODE" }))
    .toBe("https://example.com/device?code=TEST-CODE");
  expect(connectorApprovalUrl({ ...timing, kind: "oauth-pkce", authorizationUrl: "https://example.com/approve" }))
    .toBe("https://example.com/approve");
});

test.each(["http://example.com/approve", "javascript:void(0)", "https://somebody@example.com/approve", "not an address"])("reject an invalid approval URL %s", (authorizationUrl) => {
  expect(() => connectorApprovalUrl({ ...timing, kind: "oauth-pkce", authorizationUrl })).toThrow("Invalid address");
});

test.each([
  { name: "the connector's own connection id", mount: "gitHostGithub", connectionId: "gitHostGithub:k57abc", expected: "k57abc" },
  { name: "another connector's connection", mount: "gitHostGithub", connectionId: "packageRegistryNpm:k57abc", expected: undefined },
  { name: "a mount that is only a prefix", mount: "gitHost", connectionId: "gitHostGithub:k57abc", expected: undefined },
])("a completed sign-in's connection: $name", ({ mount, connectionId, expected }) => {
  expect(connectionOf({ mount, connectionId })).toBe(expected);
});
