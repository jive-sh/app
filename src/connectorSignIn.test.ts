import { expect, test } from "bun:test";
import { connectionOf, connectorApprovalUrl, connectorForm, connectorInputs, signInInputs, signInRefusal, type ConnectorInput } from "./connectorSignIn";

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
  { name: "an empty connection id", mount: "gitHostGithub", connectionId: "gitHostGithub:", expected: undefined },
  { name: "another connector's connection", mount: "gitHostGithub", connectionId: "packageRegistryNpm:k57abc", expected: undefined },
  { name: "a mount that is only a prefix", mount: "gitHost", connectionId: "gitHostGithub:k57abc", expected: undefined },
])("a completed sign-in's connection: $name", ({ mount, connectionId, expected }) => {
  expect(connectionOf({ mount, connectionId })).toBe(expected);
});

const repository = { provider: "git-host", resourceType: "repository" };
const approval = "Allow Example Host to add the organization key for SSH authentication and commit signing";
const registration = {
  name: "registerOrganizationSshKey", input: { _tag: "Choice", options: ["No", approval] },
} as const;
const device = { steps: [{ kind: "device-code" }, { kind: "done" }] } as const;

test("registration is a separate opt-in, never a required field or a checked resource", () => {
  const form = connectorForm({ declaration: { ...device, inputs: [...fields, registration] }, requested: [repository] });
  expect(form.fields).toEqual(fields);
  expect(form.registration).toEqual({ status: "available", approval });
  const values = new Map<string, string>();
  values.set(registration.name, approval);
  expect(signInInputs({ form, values, register: true })).toBeUndefined();
  values.set("Account", "Studio");
  values.set("Region", "London");
  expect(signInInputs({ form, values, register: false })).toEqual({ Account: "Studio", Region: "London" });
  expect(signInInputs({ form, values, register: true })).toEqual({
    Account: "Studio", Region: "London", registerOrganizationSshKey: approval,
  });
});

test.each([
  { name: "legacy declaration", inputs: [] },
  { name: "duplicate choices", inputs: [registration, registration] },
  { name: "free text", inputs: [{ name: registration.name, input: { _tag: "FreeText" as const } }] },
  ...[["No"], [approval, "No"], ["No", "No"], ["No", " no "], ["No", "  "], ["No", approval, "Yes"]].map((options) => ({
    name: JSON.stringify(options), inputs: [{ name: registration.name, input: { _tag: "Choice" as const, options } }],
  })),
])("unsupported registration never accepts an approval or prompts for a raw field ($name)", ({ inputs }) => {
  const form = connectorForm({ declaration: { ...device, inputs }, requested: [repository] });
  expect(form).toEqual({ fields: [], registration: { status: "unavailable" } });
  expect(signInInputs({ form, values: new Map(), register: false })).toEqual({});
  expect(signInInputs({ form, values: new Map(), register: true })).toBeUndefined();
});

test("registration requires the mounted host approval step", () => {
  const form = connectorForm({ declaration: { steps: [{ kind: "done" }], inputs: [registration] }, requested: [repository] });
  expect(form.registration).toEqual({ status: "unavailable" });
  expect(signInInputs({ form, values: new Map(), register: true })).toBeUndefined();
});

test.each([
  { name: "no resources", requested: [] },
  { name: "a different provider", requested: [{ provider: "storage", resourceType: "repository" }] },
  { name: "another Git host resource", requested: [{ provider: "git-host", resourceType: "organization" }] },
  { name: "split across two resources", requested: [
    { provider: "git-host", resourceType: "organization" }, { provider: "storage", resourceType: "repository" },
  ] },
])("no SSH scopes with $name even if the connector offers registration", ({ requested }) => {
  const form = connectorForm({ declaration: { ...device, inputs: [registration] }, requested });
  expect(form).toEqual({ fields: [], registration: { status: "notRequested" } });
  expect(signInInputs({ form, values: new Map(), register: false })).toEqual({});
  expect(signInInputs({ form, values: new Map(), register: true })).toBeUndefined();
});

test("only safe sign-in labels reach the owner", () => {
  const name = "Example Host";
  expect(signInRefusal({ name, reason: "The selected connector account did not match." }))
    .toBe("Different Example Host account. Start again with the selected account.");
  expect(signInRefusal({ name, reason: "Example Host authorization was declined." })).toBe("Approval declined");
  expect(signInRefusal({ name, reason: "This connector sign-in expired. Start it again." })).toBe("Expired");
  expect(signInRefusal({ name, reason: "Only an owner of this organization may connect it." })).toBe("Owners only");
  expect(signInRefusal({ name, reason: "Connected, but another account already uses this organization key. SSH is unavailable." }))
    .toBe("Connected. Another account uses this organization’s key. SSH is unavailable.");
  expect(signInRefusal({ name, reason: "Connected, but organization SSH registration could not be confirmed." }))
    .toBe("Connected. SSH registration unconfirmed. Check authentication and signing on Example Host before retrying.");
  expect(signInRefusal({ name, reason: "Organization SSH registration requires a current owner, a provisioned key and repositories." }))
    .toBe("Registration requires a current owner, an organization key and repository access.");
  expect(signInRefusal({ name, reason: "private provider diagnostics" })).toBe("Not allowed");
});
