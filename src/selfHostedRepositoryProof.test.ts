import { expect, test } from "bun:test";
import { githubDeviceUrl, repositoryName } from "./selfHostedRepositoryProof";

test("verification names exactly one GitHub repository", () => {
  expect(repositoryName(" Acme/Infra.core ")).toEqual({ owner: "Acme", repository: "Infra.core" });
  for (const invalid of ["Acme", "Acme/", "Acme/..", "Acme/repo/other", "https://github.com/Acme/repo"]) expect(repositoryName(invalid)).toBeUndefined();
});

test("only GitHub's device approval page receives the user", () => {
  expect(githubDeviceUrl("https://github.com/login/device")).toBe("https://github.com/login/device");
  for (const invalid of ["https://github.com.evil.test/login/device", "https://github.com@evil.test/login/device", "http://github.com/login/device"]) expect(githubDeviceUrl(invalid)).toBeUndefined();
});
