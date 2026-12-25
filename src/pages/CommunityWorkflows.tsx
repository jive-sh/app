import { useState } from "react";
import { Linking, Platform } from "react-native";
import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "../convex/functions";
import { failureOf } from "../problem";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";

type Workflows = FunctionReturnType<typeof api.workflows.list>;
type Workflow = Workflows[number];
export function CommunityWorkflows() {
  const token = useLiveSession();
  const query = useLiveQuery(api.workflows.list, token === undefined ? "skip" : { sessionToken: token });

  return (
    <PageColumn>
      {query._tag === "Loading" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
        : query._tag === "Failed" ? <Row><ErrorText mt="0" text="left">{failureOf(query.error)}</ErrorText></Row>
          : !Array.isArray(query.data) ? <Row><ErrorText mt="0" text="left">Unavailable</ErrorText></Row>
          : query.data.length === 0
            ? <Row><Dim>No workflows</Dim></Row>
            : query.data.map((workflow) => <WorkflowRow key={workflow.name} workflow={workflow} />)}
    </PageColumn>
  );
}

function WorkflowRow({ workflow: { name, npmUrl } }: { readonly workflow: Workflow }) {
  const [problem, setProblem] = useState<string>();
  const link = () => {
    let address: string | undefined;
    try {
      const parsed = new URL(npmUrl);
      if (parsed.protocol === "https:" && parsed.username === "" && parsed.password === "") address = parsed.href;
    } catch {
      // An invalid package address cannot be opened.
    }
    if (Platform.OS === "web" && address !== undefined) {
      return { render: <a href={address} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }} /> };
    }
    return {
      role: "link" as const,
      tabIndex: 0 as const,
      onPress: () => {
        setProblem(undefined);
        if (address === undefined) setProblem("Open failed");
        else void Linking.openURL(address).catch(() => setProblem("Open failed"));
      },
    };
  };
  return (
    <Row role="group" aria-label={name}>
      <YStack {...link()} aria-label={name} cursor="pointer" minH={40} justify="center">
        <RowName textDecorationLine="underline">{name}</RowName>
      </YStack>
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
    </Row>
  );
}
