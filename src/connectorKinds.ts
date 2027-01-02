import { allOf, LiveRead, mapRead } from "./convex/liveRead";

const providerPackagePrefix = "jive-resource-provider-";
/** A provider kind's package: `jive-resource-provider-<kind>`, plus legacy `jive-abstract-resource-provider-<kind>` and `jive-abstract-connector-<kind>` during transition. */
const providerPackagePrefixes = [providerPackagePrefix, "jive-abstract-resource-provider-", "jive-abstract-connector-"] as const;

/** The kind a package's name gives after the prefix, if it has both. */
const kindAfter = (prefix: string, name: string): ReadonlyArray<string> =>
  name.startsWith(prefix) && name.length > prefix.length ? [name.slice(prefix.length)] : [];

export function connectorKinds(packages: ReadonlyArray<{ readonly name: string }>): string[] {
  return [...new Set(packages.flatMap(({ name }) => providerPackagePrefixes.flatMap((prefix) => kindAfter(prefix, name))))].sort();
}

/**
 * The kinds a connector provides, by its runtime dependencies: it depends on `jive-resource-provider-<kind>` for each. A
 * package of the retired layout, one per kind and system, depends on none, so it provides nothing here.
 */
export const providedKinds = (dependencies: ReadonlyArray<string>): ReadonlyArray<string> =>
  dependencies.flatMap((name) => kindAfter(providerPackagePrefix, name));

export function mergePackageIndexReads({
  providers,
  abstracts,
}: {
  readonly providers: LiveRead<ReadonlyArray<{ readonly name: string }>>;
  readonly abstracts: LiveRead<ReadonlyArray<{ readonly name: string }>>;
}): LiveRead<ReadonlyArray<{ readonly name: string }>> {
  if (providers._tag === "Failed") return providers;
  if (abstracts._tag === "Failed") return abstracts;
  return mapRead(allOf([providers, abstracts]), (both) => both.flat());
}
