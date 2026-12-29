import { Array as Arr, Option } from "effect";
import { ConvexServerFault, isFunctionNotFoundMessage } from "./convex/errors";

export interface RepositorySlug {
  readonly owner: string;
  readonly name: string;
}

/** Resolves the organization's deploying repository, falling back to its first registered code repository. */
export const organizationRepositoryOf = (organization: {
  readonly maybeDeployingRepository: Option.Option<RepositorySlug>;
  readonly codeRepositories: ReadonlyArray<RepositorySlug>;
}): Option.Option<RepositorySlug> => Option.orElse(organization.maybeDeployingRepository, () => Arr.head(organization.codeRepositories));

/** Formats `{ owner, name }` as `<owner>/<name>`. */
export const formatRepositorySlug = (repository: RepositorySlug): string => `${repository.owner}/${repository.name}`;

const isSafeGitHubSlug = (repository: RepositorySlug): boolean => /^[\w-]+$/.test(repository.owner) && /^(?!\.{1,2}$)[\w.-]+$/.test(repository.name);

/** Validated HTTPS link to the repository on GitHub, or none if owner/name contain unsafe characters. */
export const githubRepositoryUrl = (repository: RepositorySlug): Option.Option<string> =>
  isSafeGitHubSlug(repository) ? Option.some(`https://github.com/${repository.owner}/${repository.name}`) : Option.none();

/** Validated HTTPS link to the repository's GitHub Actions page, or none if owner/name contain unsafe characters. */
export const githubActionsUrl = (repository: RepositorySlug): Option.Option<string> =>
  isSafeGitHubSlug(repository) ? Option.some(`https://github.com/${repository.owner}/${repository.name}/actions`) : Option.none();

/** True when an older organization Convex server does not expose `keys:sshPublicKey`. */
export const isMissingSshKeyFunction = (cause: unknown): boolean => {
  if (cause instanceof ConvexServerFault && cause.kind === "functionNotFound") return true;
  return cause instanceof Error && isFunctionNotFoundMessage(cause.message);
};
