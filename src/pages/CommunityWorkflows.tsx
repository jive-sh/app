import { useEffect, useId, useState } from "react";
import { Linking, Platform } from "react-native";
import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { failureOf } from "../problem";
import { server, signedInToken } from "../session";
import { ErrorText, Value } from "../theme/components";
import { Dim, PageColumn, Row, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";

type Catalog = FunctionReturnType<typeof api.workflows.list>;
type Workflow = Catalog["workflows"][number];
type State = { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "shown"; readonly catalog: Catalog };

export function CommunityWorkflows() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let open = true;
    void (async () => {
      try {
        const catalog = await server.query(api.workflows.list, { sessionToken: await signedInToken() });
        if (open) setState({ status: "shown", catalog });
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
          : state.catalog.workflows.length === 0
            ? <Row><Dim>{state.catalog.collectedAt === null ? "Unavailable" : "No workflows"}</Dim></Row>
            : state.catalog.workflows.map((workflow) => <WorkflowRow key={workflow.name} workflow={workflow} />)}
    </PageColumn>
  );
}

function WorkflowRow({ workflow }: { readonly workflow: Workflow }) {
  const [problem, setProblem] = useState<string>();
  const details = useId();
  const link = (url: string) => {
    let address: string | undefined;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" && parsed.username === "" && parsed.password === "") address = parsed.href;
    } catch {
      // An invalid package or repository address cannot be opened.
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
  const { repositoryUrl } = workflow;
  const name = Platform.OS === "web" ? workflow.name : [workflow.name, workflow.description, workflow.version].filter(Boolean).join(". ");
  return (
    <Row role="group" aria-label={workflow.name}>
      <YStack {...link(workflow.npmUrl)} aria-label={name} aria-describedby={details} cursor="pointer" gap="1">
        <RowName textDecorationLine="underline">{workflow.name}</RowName>
        <YStack id={details} gap="1">
          {workflow.description === "" ? null : <Dim>{workflow.description}</Dim>}
          <Value>{workflow.version}</Value>
        </YStack>
      </YStack>
      {repositoryUrl === null ? null : (
        <YStack {...link(repositoryUrl)} aria-label={`Repository for ${workflow.name}`} cursor="pointer" self="flex-start" minH={40} justify="center">
          <Value textDecorationLine="underline">Repository</Value>
        </YStack>
      )}
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
    </Row>
  );
}
