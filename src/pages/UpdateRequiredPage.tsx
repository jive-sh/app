import { Option } from "effect";
import type { BuildUpdate } from "../appBuildUpdate";
import { ActionButton, ErrorText, Heading, PageContent, Panel } from "../theme/components";

/**
 * Drawn in place of every page while jive.sh names a build this APK can't be updated to over the air: its title, the
 * button that downloads the new build, and, when opening the download failed, what went wrong.
 */
export function UpdateRequiredPage({ update }: { readonly update: Extract<BuildUpdate, { readonly kind: "required" }> }) {
  return (
    <PageContent>
      <Heading text="center">Please update the app</Heading>
      <Panel>
        <ActionButton emphasis="primary" onPress={update.download}>Download the update</ActionButton>
        {Option.isSome(update.maybeDownloadProblem) ? <ErrorText>{update.maybeDownloadProblem.value}</ErrorText> : null}
      </Panel>
    </PageContent>
  );
}
