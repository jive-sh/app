import { useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { failureOf } from "../problem";
import { server, signedInToken } from "../session";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";

type Workflows = FunctionReturnType<typeof api.workflows.list>;
type Workflow = Workflows[number];
type State = { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "shown"; readonly workflows: Workflows };

export function CommunityWorkflows() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let open = true;
    void (async () => {
      try {
        const workflows = await server.query(api.workflows.list, { sessionToken: await signedInToken() });
        if (!open) return;
        setState(Array.isArray(workflows) ? { status: "shown", workflows } : { status: "failed", message: "Unavailable" });
      } catch (cause) {
        if (open) setState({ status: "failed", message: failureOf(cause) });
      }
    })();
    return () => { open = false; };
  }, []);

  return (
    <PageColumn>
      {state.status === "loading" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
        : state.status === "failed" ? <Row><ErrorText mt="0" text="left">{state.message}</ErrorText></Row>
          : state.workflows.length === 0
            ? <Row><Dim>No workflows</Dim></Row>
            : state.workflows.map((workflow) => <WorkflowRow key={workflow.name} workflow={workflow} />)}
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
