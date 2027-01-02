import { Data, Effect, Option, pipe, Schema } from "effect";
import { useEffect, useState } from "react";
import { providedKinds } from "./connectorKinds";
import { ignore } from "./ignore";
import { useSameList } from "./liveQueries";
import { readJson } from "./readJson";

/** A connector's package is named after the system it connects to: `jive-connector-<system>`. */
export const connectorPackagePrefix = "jive-connector-";

/**
 * Published connectors the app offers to no organization. One that installed such a connector keeps it.
 * `jive-connector-skill-sync` serves skill-sync, a temporary tool that Jive replaces.
 */
const unofferedPackages = new Set([connectorPackagePrefix + "skill-sync"]);

/**
 * The system a published package connects to, when the app may offer to install it. None for a package that isn't a
 * connector, and for an unoffered one.
 */
export function getOfferedSystem(packageName: string): Option.Option<string> {
  const system = packageName.slice(connectorPackagePrefix.length);
  return packageName.startsWith(connectorPackagePrefix) && system !== "" && !unofferedPackages.has(packageName) ? Option.some(system) : Option.none();
}

/**
 * What npm says of a connector's newest release:
 * - `Read`: its version and the kinds it provides;
 * - `Unpublished`: npm has no such package, so nobody can install it;
 * - `Unread`: npm couldn't be reached, or its answer couldn't be read.
 */
type ConnectorRecord = Data.TaggedEnum<{
  Read: { readonly version: string; readonly kinds: ReadonlyArray<string> };
  Unpublished: {};
  Unread: {};
}>;
const ConnectorRecord = Data.taggedEnum<ConnectorRecord>();

const RegistryEntry = pipe(
  Schema.Struct({ version: Schema.String, maybeDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)) }),
  Schema.encodeKeys({ maybeDependencies: "dependencies" }),
);

const NOT_FOUND = 404;
const LIMIT_MS = 15_000;

async function fetchRecord(name: string, signal: AbortSignal): Promise<ConnectorRecord> {
  try {
    const url = `https://registry.npmjs.org/${encodeURIComponent(name)}/latest`;
    const { status, maybeBody } = await Effect.runPromise(readJson({ url, cache: "default" }), { signal });
    if (status === NOT_FOUND) return ConnectorRecord.Unpublished();
    return Option.match(Option.flatMap(maybeBody, Schema.decodeUnknownOption(RegistryEntry)), {
      onNone: () => ConnectorRecord.Unread(),
      onSome: ({ version, maybeDependencies }) =>
        ConnectorRecord.Read({ version, kinds: providedKinds(Option.match(maybeDependencies, { onNone: () => [], onSome: Object.keys })) }),
    });
  } catch {
    return ConnectorRecord.Unread();
  }
}

/** Reads one package's record and tells it once, `Unread` when time runs out. What it returns stops the read, which then tells nothing. */
function startReading(name: string, tell: (record: ConnectorRecord) => void): () => void {
  const controller = new AbortController();
  let active = true;
  const stop = () => {
    active = false;
    clearTimeout(timer);
    controller.abort();
  };
  const timer = setTimeout(() => {
    stop();
    tell(ConnectorRecord.Unread());
  }, LIMIT_MS);
  fetchRecord(name, controller.signal)
    .then((record) => {
      if (!active) return;
      clearTimeout(timer);
      tell(record);
    })
    .catch(ignore);
  return stop;
}

/** npm's record of each package, by its name, without the ones still being read. A package is read once while the page is open. */
export function useConnectorRecords(names: ReadonlyArray<string>): ReadonlyMap<string, ConnectorRecord> {
  const wanted = useSameList(names);
  const [records, setRecords] = useState<ReadonlyMap<string, ConnectorRecord>>(() => new Map());
  /** What stops each read, kept after it ended so that its package isn't read again. */
  const [stops] = useState<Map<string, () => void>>(() => new Map());
  useEffect(
    () => () => {
      for (const stop of stops.values()) stop();
      stops.clear();
    },
    [stops],
  );
  useEffect(() => {
    for (const name of wanted) {
      if (stops.has(name)) continue;
      const keep = (record: ConnectorRecord) => setRecords((known) => new Map(known).set(name, record));
      stops.set(name, startReading(name, keep));
    }
  }, [wanted, stops]);
  return records;
}
