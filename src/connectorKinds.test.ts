import { expect, test } from "bun:test";
import { LiveRead } from "./convex/liveRead";
import { connectorKinds, mergePackageIndexReads, providedKinds } from "./connectorKinds";

test("extracts and deduplicates provider kinds across jive-resource-provider- and legacy prefixes", () => {
  expect(
    connectorKinds([
      { name: "jive-resource-provider-observability" },
      { name: "jive-resource-provider-git-host" },
      { name: "jive-abstract-resource-provider-git-host" },
      { name: "jive-abstract-resource-provider-task-board" },
      { name: "jive-abstract-connector-domain-host" },
      { name: "jive-abstract-connector" },
      { name: "jive-resource-provider-" },
      { name: "jive-abstract-resource-provider-" },
      { name: "jive-abstract-connector-" },
      { name: "jive-connector-github" },
    ]),
  ).toEqual(["domain-host", "git-host", "observability", "task-board"]);
});

test("a connector provides a kind for each resource provider it depends on, and none for a retired kind package", () => {
  expect(providedKinds(["effect", "jive-abstract-connector", "jive-resource-provider-git-host", "jive-resource-provider-static-site-host"])).toEqual([
    "git-host",
    "static-site-host",
  ]);
  expect(providedKinds(["effect", "jive-abstract-connector-git-host", "jive-abstract-resource-provider-git-host", "jive-resource-provider-"])).toEqual([]);
});

test("merges resource-provider and abstraction index reads", () => {
  const providerData = [{ name: "jive-resource-provider-observability" }];
  const abstractData = [{ name: "jive-abstract-resource-provider-git-host" }];
  const providers = LiveRead.Live({ data: providerData });
  const abstracts = LiveRead.Live({ data: abstractData });
  const savedProviders = LiveRead.Saved({ data: providerData });
  const loading = LiveRead.Loading();
  const failure = LiveRead.Failed({ error: new Error("unavailable") });

  expect(mergePackageIndexReads({ providers, abstracts })).toEqual(LiveRead.Live({ data: [...providerData, ...abstractData] }));
  expect(mergePackageIndexReads({ providers: savedProviders, abstracts })).toEqual(LiveRead.Saved({ data: [...providerData, ...abstractData] }));
  expect(mergePackageIndexReads({ providers: loading, abstracts })).toEqual(loading);
  expect(mergePackageIndexReads({ providers, abstracts: loading })).toEqual(loading);
  expect(mergePackageIndexReads({ providers: failure, abstracts })).toBe(failure);
  expect(mergePackageIndexReads({ providers, abstracts: failure })).toBe(failure);
  expect(mergePackageIndexReads({ providers: loading, abstracts: failure })).toBe(failure);
});
