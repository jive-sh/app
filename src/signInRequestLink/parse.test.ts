/// <reference types="bun" />
import { expect, test } from "bun:test";
import { Option } from "effect";
import { ABSENT } from "../testDoubles/absent";
import { getPhoneLinkOfUrl, getSignInRequestOfNotificationData, getSignInRequestOfUrl, phoneLinkUrl, SignInRequestId } from "./parse";
import { getVisitOfUrl } from "./visitOfUrl";

const linked = (requestId: string, maybeApprovalLinkSecret = Option.none<string>()) =>
  Option.some({ requestId: SignInRequestId.make(requestId), maybeApprovalLinkSecret });

test("a login link names its request; any other link names none", () => {
  expect(getSignInRequestOfUrl("https://jive.sh/login?request=k57abc")).toEqual(linked("k57abc"));
  expect(getSignInRequestOfUrl("https://jive.sh/login?x=1&request=k57%2Dabc#top")).toEqual(linked("k57-abc"));
  for (const href of [
    "https://jive.sh/login",
    "https://jive.sh/login?request=",
    "https://jive.sh/login?request",
    "https://jive.sh/?request=k57abc",
    "not a url",
  ]) {
    expect(getSignInRequestOfUrl(href)).toEqual(Option.none());
  }
});

test("only the login link supplies a direct approval secret", () => {
  expect(getSignInRequestOfUrl("https://jive.sh/login?request=abc&approval=can%2Bapprove%3D")).toEqual(linked("abc", Option.some("can+approve=")));
  expect(getSignInRequestOfUrl("https://jive.sh/login?request=abc&approval=")).toEqual(linked("abc"));
  expect(getSignInRequestOfUrl("https://jive.sh/login?approval=secret")).toEqual(Option.none());
  expect(getSignInRequestOfUrl("https://jive.sh/login?request=abc&approval=%")).toEqual(Option.none());
  expect(getSignInRequestOfNotificationData({ kind: "signInRequest", requestId: "abc", approval: "ignored" })).toEqual(
    Option.some(SignInRequestId.make("abc")),
  );
});

test.each([
  { name: "another notification", data: { kind: "other", requestId: "k57abc" } },
  { name: "one without a request", data: { kind: "signInRequest" } },
  { name: "one with an empty request", data: { kind: "signInRequest", requestId: "" } },
  { name: "one whose request isn't a text", data: { kind: "signInRequest", requestId: 57 } },
  { name: "one that carries nothing", data: ABSENT },
])("$name names no request", ({ data }) => {
  expect(getSignInRequestOfNotificationData(data)).toEqual(Option.none());
});

test("an add-phone link carries the request and its claim secret, and round-trips", () => {
  const link = { requestId: SignInRequestId.make("k57abc"), claimSecret: "jive_claim_a+b/c" };
  const href = phoneLinkUrl("https://jive.sh", link);
  expect(getPhoneLinkOfUrl(href)).toEqual(Option.some(link));
  expect(getPhoneLinkOfUrl("https://jive.sh/add-phone?request=k57abc")).toEqual(Option.none());
  expect(getPhoneLinkOfUrl("https://jive.sh/add-phone?request=k57abc&claim=")).toEqual(Option.none());
  expect(getPhoneLinkOfUrl("https://jive.sh/login?request=k57abc&claim=x")).toEqual(Option.none());
  expect(getSignInRequestOfUrl(href)).toEqual(Option.none());
});

test("a link opens the page it is for, and never as a tapped notification", () => {
  const requestId = SignInRequestId.make("k57abc");
  expect(getVisitOfUrl("https://jive.sh/login?request=k57abc&approval=s")).toEqual(
    Option.some({ kind: "approve", requestId, maybeApprovalLinkSecret: Option.some("s"), openedFrom: "link" }),
  );
  expect(getVisitOfUrl("https://jive.sh/add-phone?request=k57abc&claim=x")).toEqual(Option.some({ kind: "addPhone", link: { requestId, claimSecret: "x" } }));
  expect(getVisitOfUrl("https://jive.sh/keychain")).toEqual(Option.none());
});
