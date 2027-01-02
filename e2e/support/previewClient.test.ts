import { expect, test } from "bun:test";
import { Option } from "effect";
import { reasonNobodyCanSignIn } from "./previewClient";

/** The file as the build writes it (`renderPreviewClient` in jive-abstract-app-expo). */
const served = (client: string, isOfSameBranch: boolean) =>
  JSON.stringify({ branch: "new-login", commit: "1a2b3c4d5e6f708192a3b4c5d6e7f80912345678", client, isOfSameBranch });

test("people can sign in on a preview with its branch's server", () => {
  expect(reasonNobodyCanSignIn(served("@jive-sh/server-client@0.92.0-preview-5e6f7081", true))).toEqual(Option.none());
});

test("nobody can on a preview that talks to production's, and the reason names its client", () => {
  const reason = Option.getOrThrow(reasonNobodyCanSignIn(served("@jive-sh/server-client@0.89.0", false)));
  expect(reason).toStartWith("This preview was built with @jive-sh/server-client@0.89.0, which names production's server");
});

test("a preview that doesn't say is an error, not a reason to skip its test", () => {
  for (const text of ["<!doctype html>", "{}", '{ "client": "@jive-sh/server-client@0.89.0" }']) expect(() => reasonNobodyCanSignIn(text)).toThrow();
});
