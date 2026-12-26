import { allOf, LiveRead, mapRead } from "./convex/liveRead";

/** A provider kind's package: `jive-resource-provider-<kind>`, plus legacy `jive-abstract-resource-provider-<kind>` and `jive-abstract-connector-<kind>` during transition. */
const providerPackagePrefixes = [
  "jive-resource-provider-",
  "jive-abstract-resource-provider-",
  "jive-abstract-connector-",
] as const;

export function connectorKinds(packages: ReadonlyArray<{ readonly name: string }>): string[] {
  return [...new Set(packages.flatMap(({ name }) => providerPackagePrefixes.flatMap((prefix) =>
    name.startsWith(prefix) && name.length > prefix.length ? [name.slice(prefix.length)] : [])))].sort();
}

export function mergePackageIndexReads(input: {
  readonly providers: LiveRead<ReadonlyArray<{ readonly name: string }>>;
  readonly abstracts: LiveRead<ReadonlyArray<{ readonly name: string }>>;
}): LiveRead<ReadonlyArray<{ readonly name: string }>> {
  const { providers, abstracts } = input;
  if (providers._tag === "Failed") return providers;
  if (abstracts._tag === "Failed") return abstracts;
  return mapRead(allOf([providers, abstracts]), ([providerPackages, abstractPackages]) => [
    ...providerPackages,
    ...abstractPackages,
  ]);
}
