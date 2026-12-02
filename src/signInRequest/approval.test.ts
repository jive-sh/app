/// <reference types="bun" />
import { expect, test } from "bun:test";
import type { SignInRequestId } from "../signInRequestLink/parse";
import { approvalArgumentsOf, trustOfferOf } from "./approval";

const requestId = "k57abc" as SignInRequestId;

test.each([
  { name: "no request", approval: undefined, expected: {} },
  { name: "a request, machine left untrusted", approval: { requestId, approvalLinkSecret: "fixture-secret" }, expected: { signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret" } },
  {
    name: "a request with Trust this machine ticked",
    approval: { requestId, approvalLinkSecret: "fixture-secret", trustedMachineName: "Work laptop" },
    expected: { signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret", trustedMachineName: "Work laptop" },
  },
  // The server trims the name and falls back to the operating system's name, so the page sends the field as typed.
  { name: "a request trusted with an empty name", approval: { requestId, approvalLinkSecret: "fixture-secret", trustedMachineName: "" }, expected: { signInRequestId: "k57abc", approvalLinkSecret: "fixture-secret", trustedMachineName: "" } },
])("a ceremony approving $name sends exactly those arguments", ({ approval, expected }) => {
  expect(approvalArgumentsOf(approval)).toStrictEqual(expected);
});

test.each([
  { name: "a request with no machine (the Jive app, jive 0.12 or older)", machine: undefined, expected: undefined },
  { name: "an untrusted machine", machine: { name: "Alex's MacBook Pro", trusted: false }, expected: { defaultMachineName: "Alex's MacBook Pro" } },
  { name: "a machine the account already trusts", machine: { name: "Work laptop", trusted: true }, expected: undefined },
])("Trust this machine is offered for $name as expected", ({ machine, expected }) => {
  expect(trustOfferOf(machine)).toStrictEqual(expected);
});
