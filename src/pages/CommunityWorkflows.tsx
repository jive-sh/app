import { Option } from "effect";
import { useState } from "react";
import { Linking, Platform } from "react-native";
import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "../convex/functions";
import { formatFailure, userError } from "../problem";
import { useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { ErrorText } from "../theme/components";
import { RowProblem } from "../theme/drawSome";
import { Dim, PageColumn, Row, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";

type Workflow = FunctionReturnType<typeof api.workflows.list>[number];

export function CommunityWorkflows() {
  const query = useLiveQuery(
    api.workflows.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );

  return (
    <PageColumn>
      {query._tag === "Loading" ? (
        <Row items="center" borderBottomWidth={0}>
          <Spinner color="color" />
        </Row>
      ) : query._tag === "Failed" ? (
        <Row>
          <ErrorText mt="0" text="left">
            {formatFailure(query.error, "Couldn’t load community workflows.")}
          </ErrorText>
        </Row>
      ) : !Array.isArray(query.data) ? (
        <Row>
          <ErrorText mt="0" text="left">
            {userError("Couldn’t load community workflows.", "Jive’s server returned an unexpected response.", "Refresh the page or try again in a moment.")}
          </ErrorText>
        </Row>
      ) : query.data.length === 0 ? (
        <Row>
          <Dim>No workflows</Dim>
        </Row>
      ) : (
        query.data.map((workflow) => <WorkflowRow key={workflow.name} workflow={workflow} />)
      )}
    </PageColumn>
  );
}

/** A package's page, none for an address that isn't a plain https one. */
const getSafeAddress = (address: string): Option.Option<string> =>
  Option.map(
    Option.filter(
      Option.liftThrowable((text: string) => new URL(text))(address),
      ({ protocol, username, password }) => protocol === "https:" && username === "" && password === "",
    ),
    ({ href }) => href,
  );

function WorkflowRow({ workflow: { name, npmUrl } }: { readonly workflow: Workflow }) {
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const maybeAddress = getSafeAddress(npmUrl);
  const fail = () =>
    setProblem(
      Option.some(
        userError("Couldn’t open the package page.", "Your device couldn’t open this link in a browser.", "Try again or search for the package on npm."),
      ),
    );
  const link =
    Platform.OS === "web" && Option.isSome(maybeAddress)
      ? { render: <a href={maybeAddress.value} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }} /> }
      : {
          role: "link" as const,
          tabIndex: 0 as const,
          onPress: () => {
            setProblem(Option.none());
            if (Option.isNone(maybeAddress)) fail();
            else Linking.openURL(maybeAddress.value).catch(fail);
          },
        };
  return (
    <Row role="group" aria-label={name}>
      <YStack {...link} aria-label={name} cursor="pointer" minH={40} justify="center">
        <RowName textDecorationLine="underline">{name}</RowName>
      </YStack>
      <RowProblem maybeProblem={maybeProblem} />
    </Row>
  );
}
