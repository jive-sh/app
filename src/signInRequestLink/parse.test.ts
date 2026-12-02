/// <reference types="bun" />
import { expect, test } from "bun:test";
import { phoneLinkOfUrl, phoneLinkUrl, signInRequestOfNotificationData, signInRequestOfUrl } from "./parse";

test("a login link names its request; any other link names none", () => {
  expect(signInRequestOfUrl("https://jive.sh/login?request=k57abc")).toEqual({ requestId: "k57abc" as never });
  expect(signInRequestOfUrl("https://jive.sh/login?x=1&request=k57%2Dabc#top")).toEqual({ requestId: "k57-abc" as never });
  expect(signInRequestOfUrl("https://jive.sh/login")).toBeUndefined();
  expect(signInRequestOfUrl("https://jive.sh/login?request=")).toBeUndefined();
  expect(signInRequestOfUrl("https://jive.sh/?request=k57abc")).toBeUndefined();
  expect(signInRequestOfUrl("not a url")).toBeUndefined();
});

test("only the login link supplies a direct approval secret", () => {
  expect(signInRequestOfUrl("https://jive.sh/login?request=abc&approval=can%2Bapprove%3D"))
    .toEqual({ requestId: "abc" as never, approvalLinkSecret: "can+approve=" });
  expect(signInRequestOfUrl("https://jive.sh/login?approval=secret")).toBeUndefined();
  expect(signInRequestOfUrl("https://jive.sh/login?request=abc&approval=%")).toBeUndefined();
  expect(signInRequestOfNotificationData({ kind: "signInRequest", requestId: "abc", approval: "ignored" })).toBe("abc" as never);
});

test("only a sign-in request notification names a request", () => {
  expect(signInRequestOfNotificationData({ kind: "signInRequest", requestId: "k57abc" })).toBe("k57abc" as never);
  expect(signInRequestOfNotificationData({ kind: "other", requestId: "k57abc" })).toBeUndefined();
  expect(signInRequestOfNotificationData({ kind: "signInRequest" })).toBeUndefined();
  expect(signInRequestOfNotificationData(null)).toBeUndefined();
});

test("an add-phone link carries the request and its claim secret, and round-trips", () => {
  const link = { requestId: "k57abc" as never, claimSecret: "jive_claim_a+b/c" };
  const href = phoneLinkUrl("https://jive.sh", link);
  expect(phoneLinkOfUrl(href)).toEqual(link);
  expect(phoneLinkOfUrl("https://jive.sh/add-phone?request=k57abc")).toBeUndefined();
  expect(phoneLinkOfUrl("https://jive.sh/login?request=k57abc&claim=x")).toBeUndefined();
  expect(signInRequestOfUrl(href)).toBeUndefined();
});
