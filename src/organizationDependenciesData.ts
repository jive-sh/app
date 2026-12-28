import { Array as Arr, Option, pipe } from "effect";
import { useEffect, useState } from "react";
import { callsTo, organizationCalls, organizationServerAt } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { hasData, LiveRead, mapRead, useOrganizationQuery } from "./liveQueries";
import { CONNECTORS_UNAVAILABLE, type ConnectorGroups } from "./organizationConnectorsData";
import { Problem } from "./problem";
import type { Organization } from "./session";
import { useStableOption } from "./stableOption";

/**
 * Adding a connector or a workflow package to an organization: its own server commits the package to the organization's
 * repository (`dependencies:add` there), and its pipeline deploys it. `dependencies:additions` says which additions the
 * running server was built with and which are still deploying.
 */

export type DependencyAddition = {
  readonly package: string;
  readonly kind: "connector" | "workflow";
  readonly version: string;
  readonly commit: string;
  readonly repository: string;
  readonly addedBy: string;
  readonly addedAt: number;
  readonly deployed: boolean;
};

export type DependencyCommit = Pick<DependencyAddition, "package" | "version" | "commit" | "repository">;

type AddAnswer =
  | (DependencyCommit & { readonly status: "committed" })
  | { readonly status: "needsGitHost"; readonly reason: string }
  | { readonly status: "refused"; readonly reason: string };

export type InstallAvailability = { readonly available: true } | { readonly available: false; readonly reason: string };
const checkInstallAvailability = makeFunctionReference<"action", Record<string, never>, InstallAvailability>("dependencies:installAvailability");

const checkAvailability = async ({ name, maybeUrl }: { readonly name: string; readonly maybeUrl: Option.Option<string> }) => {
  const url = Option.getOrThrowWith(maybeUrl, () => CONNECTORS_UNAVAILABLE);
  return await callsTo(organizationServerAt({ organization: name, url })).action(checkInstallAvailability, {});
};

/** Whether the organization's server can commit a package now, asked again whenever its git accounts change. */
export function useCanInstall({
  organization,
  maybeGroups,
  enabled,
}: {
  readonly organization: Organization;
  readonly maybeGroups: Option.Option<ConnectorGroups>;
  readonly enabled: boolean;
}): InstallAvailability {
  const { name } = organization;
  const maybeUrl = useStableOption(Option.map(Option.fromUndefinedOr(organization.convexServer), ({ url }) => url));
  const gitHosts = pipe(
    maybeGroups,
    Option.flatMap(({ categories }) => Arr.findFirst(categories, ({ kind }) => kind === "git-host")),
    Option.match({ onNone: () => [], onSome: ({ connectors }) => connectors }),
  ).map((connector) => ({ ...connector, reached: Option.getOrElse(connector.maybeRepositories, () => []) }));
  const pins = JSON.stringify(gitHosts.map(({ mount, connections, reached }) => [mount, connections.map(({ connectionId }) => connectionId), reached]));
  const [maybeResult, setResult] = useState(Option.none<{ readonly pins: string; readonly answer: InstallAvailability }>());
  const unavailable = pipe(
    maybeGroups,
    Option.flatMap(({ maybeInstallBlocked }) => maybeInstallBlocked),
    Option.getOrElse(() =>
      Option.match(Arr.head(gitHosts.flatMap(({ reached }) => reached)), {
        onNone: () => "The organization’s deployment repository is unavailable.",
        onSome: (repository) => `Needs a git-host account that can write to ${repository.name}`,
      }),
    ),
  );
  useEffect(() => {
    if (!enabled) return () => {};
    let active = true;
    const settle = (answer: InstallAvailability) => {
      if (active) setResult(Option.some({ pins, answer }));
    };
    setResult(Option.none());
    checkAvailability({ name, maybeUrl }).then(settle, () => settle({ available: false, reason: unavailable }));
    return () => {
      active = false;
    };
  }, [name, maybeUrl, enabled, pins, unavailable]);
  return pipe(
    maybeResult,
    Option.filter((result) => result.pins === pins),
    Option.match({
      onNone: () => ({ available: false, reason: "Checking repository write access…" }),
      onSome: ({ answer }) => answer,
    }),
  );
}

const add = makeFunctionReference<"action", { package: string }, AddAnswer>("dependencies:add");
const additions = makeFunctionReference<
  "query",
  Record<string, never>,
  { readonly status: "read"; readonly additions: ReadonlyArray<DependencyAddition> } | { readonly status: "refused"; readonly reason: string }
>("dependencies:additions");

/** Commits `name` to the organization's repository; fails with a label when its server commits nothing. */
export async function addDependency(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly name: string;
}): Promise<DependencyCommit> {
  const answer = await organizationCalls(input.organization, CONNECTORS_UNAVAILABLE).action(add, { package: input.name });
  if (answer.status === "needsGitHost") {
    throw new Problem({
      why: answer.reason.startsWith("Needs a git-host account that can write to ")
        ? `${answer.reason}.`
        : "This organization needs a connected git-host account with write access to its repository.",
      recoveryAction: "Connect a git-host account with write access in Connectors, then try again.",
    });
  }
  if (answer.status === "refused") {
    const reason = answer.reason;
    if (reason.startsWith("Only an owner")) {
      throw new Problem({
        why: "Only organization owners can add packages.",
        recoveryAction: "Ask an organization owner to add this package.",
      });
    }
    if (reason.startsWith("Choose one GitHub account") || reason.includes("more than one git host connection")) {
      throw new Problem({
        why: "More than one GitHub account is connected, so Jive doesn’t know which one to commit with.",
        recoveryAction: "Choose a GitHub account for this repository on the Connectors page, then try again.",
      });
    }
    if (reason.includes("pipeline’s frozen install") || reason.includes("pipeline's frozen install")) {
      throw new Problem({
        why: "Lockfile preparation isn’t available for this organization’s deployment pipeline yet.",
        recoveryAction: "Update the organization’s deployment workflow or try again later.",
      });
    }
    if (reason.includes("workflow did not return a prepared lock") || reason.includes("workflow could not be dispatched")) {
      throw new Problem({
        why: "The deployment workflow didn’t return an updated lockfile.",
        recoveryAction: "Check the organization’s GitHub Actions workflow and try again.",
      });
    }
    throw new Problem({
      why: "This organization’s server couldn’t commit the package right now.",
      recoveryAction: "Check the repository connection and try again in a moment.",
    });
  }
  return answer;
}

const newestOf = (additions: ReadonlyArray<DependencyAddition>): ReadonlyMap<string, DependencyAddition> => {
  const newest = new Map<string, DependencyAddition>();
  for (const addition of additions) if (!newest.has(addition.package)) newest.set(addition.package, addition);
  return newest;
};

/** The newest addition of each package, as the organization's server reads them. */
export function useDependencyAdditions(input: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly enabled: boolean;
}): LiveRead<ReadonlyMap<string, DependencyAddition>> {
  const read = useOrganizationQuery(input.organization, { query: additions, args: input.enabled ? {} : "skip", unavailable: CONNECTORS_UNAVAILABLE });
  if (hasData(read) && read.data.status === "refused") {
    return LiveRead.Failed({
      error: new Problem({
        why: "Your account doesn’t have permission to view package additions here.",
        recoveryAction: "Ask an organization owner for access.",
      }),
    });
  }
  return mapRead(read, (answer) => newestOf(answer.status === "read" ? answer.additions : []));
}
