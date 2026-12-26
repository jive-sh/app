/// <reference types="bun" />
import { expect, test } from "bun:test";
import { Option } from "effect";
import { SignInRequestId } from "../signInRequestLink/parse";
import { approvalArgumentsOf, getTrustOffer, trustArgumentsOf } from "./approval";

const requestId = SignInRequestId.make("k57abc");
const direct = { requestId, approvalLinkSecret: "fixture-secret" };

test.each([
  { name: "machine left untrusted", maybeTrustedMachineName: Option.none<string>(), trust: {} },
  { name: "with Trust this machine ticked", maybeTrustedMachineName: Option.some("Work laptop"), trust: { trustedMachineName: "Work laptop" } },
  // The server trims the name and falls back to the operating system's name, so the page sends the field as typed.
  { name: "trusted with an empty name", maybeTrustedMachineName: Option.some(""), trust: { trustedMachineName: "" } },
])("a ceremony approving a request, $name, sends exactly those arguments", ({ maybeTrustedMachineName, trust }) => {
  expect<unknown>(approvalArgumentsOf({ ...direct, maybeTrustedMachineName })).toStrictEqual({
    signInRequestId: "k57abc",
    approvalLinkSecret: "fixture-secret",
    ...trust,
  });
  expect<unknown>(trustArgumentsOf({ requestId, maybeTrustedMachineName })).toStrictEqual(trust);
});

test.each([
  { name: "a request with no machine (the Jive app, jive 0.12 or older)", maybeMachine: Option.none(), expected: Option.none() },
  {
    name: "an untrusted machine",
    maybeMachine: Option.some({ name: "Example laptop", trusted: false }),
    expected: Option.some({ defaultMachineName: "Example laptop" }),
  },
  { name: "a machine the account already trusts", maybeMachine: Option.some({ name: "Work laptop", trusted: true }), expected: Option.none() },
])("Trust this machine is offered for $name as expected", ({ maybeMachine, expected }) => {
  expect(getTrustOffer(maybeMachine)).toEqual(expected);
});
