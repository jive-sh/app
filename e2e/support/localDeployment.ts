import { Array as Arr, Option } from "effect";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface LocalDeployment {
  readonly name: string;
  readonly url: string;
  readonly siteUrl: string;
}

/** The deployment a Convex project's `.env.local` names, with "(none)" for what it doesn't say. */
export function readDeployment(project: string): LocalDeployment {
  const lines = readFileSync(resolve(project, ".env.local"), "utf8").split("\n");
  const valueOf = (name: string): string => {
    const maybeLine = Arr.findFirst(lines, (line) => line.startsWith(name + "="));
    return Option.match(maybeLine, { onNone: () => "(none)", onSome: (line) => line.slice(name.length + 1).trim() });
  };
  return { name: valueOf("CONVEX_DEPLOYMENT"), url: valueOf("CONVEX_URL"), siteUrl: valueOf("CONVEX_SITE_URL") };
}

/** Whether a deployment is an anonymous one on this machine, the only kind a test may write to. */
export const isAnonymous = ({ name, url }: LocalDeployment): boolean => name.startsWith("anonymous:") && url.startsWith("http://127.0.0.1:");
