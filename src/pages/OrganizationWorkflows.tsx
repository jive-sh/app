import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, useWindowDimensions } from "react-native";
import * as Linking from "expo-linking";
import { api } from "@jive-sh/server-client";
import { retentionOf, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { workflowWords } from "@jive-sh/workflow-platform/dashboard/words.ts";
import type { TamaguiElement } from "@tamagui/core";
import { withoutRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { useLiveQuery } from "../liveQueries";
import { addDependency, useDependencyAdditions, useInstallAvailability, type DependencyCommit } from "../organizationDependenciesData";
import { useOrganizationConnectorGroups, type ConnectorGroups, type OrganizationServerRead } from "../organizationConnectorsData";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../organizationDependencyAdd";
import {
  commentCountsOf, commentVersionOf, readProposalGraph, setWorkflowBudgets, setWorkflowRunLimit, useInstalledWorkflows, useOrganizationWorkflowPause, useProposal, useRegisteredGraph, useWorkflowComments,
  useWorkflowProposals, useWorkflowRequirements, type InstalledWorkflow, type ProposalSummary, type ResourceRequirement, type WorkflowBudgets, type WorkflowRunLimit,
} from "../organizationWorkflowView";
import { useRecentRuns, useStepRunStats } from "../organizationWorkflowRuns";
import { mostStopped, runOutputs, whereRunsStopped } from "../workflowRuns";
import { useWorkflowCatalog, workflowPrefix } from "../organizationWorkflowsData";
import { CURRENT_VERSION, type WorkflowFocus } from "../place";
import { pathOfPlace } from "../place/parse";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { useAppearance } from "../theme";
import { ActionButton, ErrorText, Value } from "../theme/components";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { DenseRow, Dim, Row, RowName, Segmented } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { WorkflowDiagram, type TappedElement, type WorkflowDiagramProps } from "../workflowDiagram";
import { OVER_DIAGRAM, useEndFullscreen, useEndFullscreenWithPage, useFullscreenDiagram } from "../workflowDiagram/fullscreen";
import { FullscreenPending } from "../workflowDiagram/FullscreenPending";
import { AddConnector, CommitLink } from "./AddConnector";
import { CommentSheet, elementWords, type CommentDrafts } from "./CommentSheet";
import { OrganizationSpendingLimit } from "./OrganizationSpendingLimit";
import { OrganizationWorkflowPause } from "./OrganizationWorkflowPause";
import type { OrganizationPageProps } from "./organizationTabs";
import { UNKNOWN } from "./organizationTexts";
import { WorkflowErrorBoundary } from "./WorkflowErrorBoundary";
import { WorkflowSetup } from "./WorkflowSetup";
import { WorkflowAgentQueues } from "./WorkflowAgentQueues";
import { endedText, fileWritesText, limitText, medianText, mostStoppedText, runOutputText, runOutputsText, runText, stepStopsText, stopReasonsText, taskPartsText, taskTotalText, taskTotalsOf, type TaskTotals } from "./workflowRunTexts";

const addLabel = "+ Add workflow";
const allLabel = "All workflows";

/** The ref of a workflow package's main branch, the version that stands for today's when the workflow isn't installed. */
const MAIN_BRANCH = "main";

/** Wide enough to draw the current and proposed versions side by side, and the comments beside the diagram. */
const WIDE = 1000;

const workflowAddress = (organization: string, workflow: WorkflowFocus) =>
  `https://jive.sh${pathOfPlace({ page: "organization", name: organization, tab: "workflows", workflow })}`;

/** Changing the path takes the address to a diagram, clearing any open comment. */
const atSubSteps = ({ workflow, version }: WorkflowFocus, subSteps: ReadonlyArray<string>): WorkflowFocus =>
  ({ workflow, version, ...(subSteps.length === 0 ? {} : { subSteps }) });

export function OrganizationWorkflows({ organization, workflowFocus, onWorkflowFocusChange, layout }: Pick<OrganizationPageProps, "organization" | "workflowFocus" | "onWorkflowFocusChange"> & {
  readonly layout?: (selector: ReactNode, content: ReactNode, showingDiagram: boolean) => ReactNode;
}) {
  const { name } = organization;
  const read = useInstalledWorkflows(organization);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [connector, setConnector] = useState<{ readonly kind: string; readonly workflowLabel: string }>();
  const connectors = useOrganizationConnectorGroups({ organization, enabled: true });
  const groups = connectors.status === "success" ? connectors.data : undefined;
  const canAdd = ORGANIZATION_DEPENDENCY_ADD_ENABLED && groups?.canConnect === true;
  const showAdd = canAdd && adding;
  const availability = useInstallAvailability(organization, groups, showAdd);
  const publicIndex = useLiveQuery(api.packageIndex.list, showAdd ? { kind: "workflow" } : "skip");
  const catalog = useWorkflowCatalog({ name, enabled: showAdd });
  const workflows = read.status === "success" ? read.data : [];
  const chosen = workflows.find((workflow) => workflow.name === workflowFocus?.workflow);
  const inFlight = useRef(false);
  const [receipt, setReceipt] = useState<DependencyCommit>();
  const additions = useDependencyAdditions({ organization, enabled: showAdd && receipt !== undefined });
  const deployed = receipt !== undefined && additions.status === "success" && additions.data.get(receipt.package)?.deployed === true;
  const close = () => {
    if (inFlight.current) return;
    setAdding(false);
    setReceipt(undefined);
  };
  const install = async ({ packageName }: { readonly packageName: string }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setReceipt(await withoutRestart(() => addDependency({ organization, name: packageName })));
    } finally {
      inFlight.current = false;
    }
  };

  const select = (workflow?: string) => {
    onWorkflowFocusChange(workflow === undefined ? undefined : { workflow, version: CURRENT_VERSION });
    setOpen(false);
    close();
  };
  const options: DropdownOption[] = [{
    key: "all", label: allLabel, selected: !showAdd && workflowFocus === undefined, onPress: () => select(),
  }, ...workflows.map((workflow) => ({
    key: "workflow:" + workflow.name,
    label: workflow.name,
    selected: !showAdd && workflow.name === chosen?.name,
    onPress: () => select(workflow.name),
  }))];
  if (canAdd) options.push({
    key: "add-workflow", label: addLabel, selected: showAdd,
    onPress: () => { setAdding(true); setOpen(false); },
  });

  const back = () => setConnector(undefined);
  const packages = publicIndex.status === "success" ? publicIndex.data.filter(({ name }) => name.startsWith(workflowPrefix)).map(({ name, npmUrl }) =>
    (catalog.status === "success" ? catalog.data.packages.find((item) => item.name === name) : undefined) ??
    { name, npmUrl, version: null, status: "pending" as const, workflows: [] }) : undefined;
  const selector = <Dropdown label="Organization workflow" listLabel="Organization workflows"
      shown={showAdd ? connector === undefined ? addLabel : "+ Add connector" : workflowFocus?.workflow ?? allLabel}
      open={open} onToggle={() => {
        if (connector !== undefined || inFlight.current) return;
        setOpen(!open);
      }} options={options} />;
  const content = <>
    {!showAdd && !open && workflowFocus === undefined && organization.convexServer !== undefined
      ? <OrganizationWorkflowControls organization={organization} canManage={groups?.canConnect === true} /> : null}
    {showAdd && receipt !== undefined && !open ? <YStack px="4" py="3" gap="3">
      <RowName>{receipt.package}</RowName>
      <Value>{deployed ? "Deployed" : "Deploying"}</Value>
      <CommitLink commit={receipt} />
      <ActionButton emphasis="secondary" size="small" onPress={close}>Close</ActionButton>
    </YStack> : showAdd ? <>
      <YStack display={!open && connector === undefined && receipt === undefined ? "flex" : "none"}>
        <WorkflowSetup packages={packages} canManage={canAdd} groups={groups}
          catalogProblem={publicIndex.status === "error" ? failureOf(publicIndex.error) : undefined}
          onConnector={setConnector} onCancel={close} onAdd={install} availability={availability} />
      </YStack>
      {connector !== undefined ? groups?.canConnect === true ?
        <AddConnector organization={organization} groups={groups.categories} initialKind={connector.kind}
          availability={availability} cancelLabel={"Back to " + connector.workflowLabel} onCancel={back} onConnected={back} /> : <Row>
          <Dim>{groups === undefined ? "Connectors unavailable" : "Owners only"}</Dim>
          <ActionButton emphasis="secondary" size="small" onPress={back}>{"Back to " + connector.workflowLabel}</ActionButton>
        </Row> : null}
    </> : open ? null : read.status === "error" ? <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>
      : read.status === "pending" ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
        : workflowFocus === undefined
          ? workflows.length === 0 ? <Row><Dim>None</Dim></Row> : <WorkflowOverview workflows={workflows} onOpen={select} />
          : <WorkflowErrorBoundary key={workflowFocus.workflow}>
            <OpenWorkflow organization={organization} name={workflowFocus.workflow} workflow={chosen} groups={groups}
              focus={workflowFocus} onFocus={onWorkflowFocusChange} />
          </WorkflowErrorBoundary>}
  </>;
  const showingDiagram = !open && !showAdd && read.status === "success" && workflowFocus !== undefined && workflowFocus.element === undefined;
  return layout === undefined ? <>{selector}{content}</> : layout(selector, content, showingDiagram);
}

function OrganizationWorkflowControls({ organization, canManage }: { readonly organization: Organization; readonly canManage: boolean }) {
  const admission = useOrganizationWorkflowPause(organization);
  return <>
    <WorkflowErrorBoundary message="Workflow admission couldn’t open." retryLabel="Retry workflow admission">
      <OrganizationWorkflowPause organization={organization} canManage={canManage} read={admission} />
    </WorkflowErrorBoundary>
    <WorkflowErrorBoundary message="The spending limit couldn’t open." retryLabel="Retry spending limit">
      <OrganizationSpendingLimit organization={organization} canManage={canManage} admissionOpen={admission.status === "success" && !admission.data} />
    </WorkflowErrorBoundary>
  </>;
}

/** What the version switch shows: the version running, a proposal, or both beside each other. */
type Showing = "current" | "proposed" | "both";

/**
 * One workflow: its description first, then its diagram, current or proposed, with comments on its elements, then its
 * tasks now and what it uses.
 * A workflow the organization doesn't install (`workflow` absent) has no tasks; its proposal under `main`, the workflow
 * package's main branch, stands for today's version, and the others are compared with it.
 */
function OpenWorkflow({ organization, name, workflow, groups, focus, onFocus }: {
  readonly organization: Organization;
  readonly name: string;
  readonly workflow?: InstalledWorkflow;
  readonly groups?: ConnectorGroups;
  readonly focus: WorkflowFocus;
  readonly onFocus: (focus: WorkflowFocus) => void;
}) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const fullscreen = useFullscreenDiagram();
  useEndFullscreenWithPage();
  // In the app a fullscreen diagram fills the page, so what is beside it makes room. A browser draws it above the page.
  const filling = Platform.OS === "web" ? undefined : fullscreen;
  const [drafts] = useState<CommentDrafts>(() => new Map());
  const { scheme } = useAppearance();
  const installed = workflow !== undefined;
  const requirements = useWorkflowRequirements(organization, installed ? name : undefined);
  const proposalsRead = useWorkflowProposals(organization, name);
  const allProposals = proposalsRead.status === "success" ? proposalsRead.data : [];
  /** Today's version: the running one, or for a workflow not installed here, its package's main branch. */
  const currentVersion = installed ? CURRENT_VERSION : MAIN_BRANCH;
  const proposals = allProposals.filter((one) => one.ref !== currentVersion);
  const proposal = proposals.find((one) => one.ref === focus.version);
  const subSteps = focus.subSteps ?? [];
  const [panGroup] = useState<NonNullable<WorkflowDiagramProps["panGroup"]>>(() => new Set());
  const [showing, setShowing] = useState<Showing>(focus.version === currentVersion ? "current" : "proposed");
  // The proposal compared: the one the address names, else the newest.
  const compared: ProposalSummary | undefined = proposal ?? proposals[0];
  // A sub-workflow address names an exact proposal even if another is listed as the newest.
  const proposalRef = subSteps.length > 0 && focus.version !== currentVersion ? focus.version : compared?.ref;
  const proposed = useProposal(organization, proposalRef === undefined ? undefined : { workflow: name, ref: proposalRef });
  const running = useRegisteredGraph(organization, installed ? name : undefined);
  const main = useProposal(organization, installed ? undefined : { workflow: name, ref: MAIN_BRANCH });
  const currentRead = installed ? running : main;
  const proposedGraph = proposed.status === "success" && proposed.data !== null ? proposed.data.graph : undefined;
  const runningGraph = currentRead.status === "success" ? currentRead.data?.graph : undefined;
  const innerGraphs = useProposedSubWorkflows(organization, subSteps.length === 0 ? proposedGraph : undefined, proposalRef);
  const [pickingProposal, setPickingProposal] = useState(false);

  // The address names one version; the switch follows it, and "both" keeps the proposal it compares.
  useEffect(() => {
    if (focus.version === currentVersion && showing === "proposed") setShowing("current");
    if (focus.version !== currentVersion && showing === "current") setShowing("proposed");
  }, [focus.version]);
  useEffect(() => {
    if (!wide && showing === "both") setShowing(focus.version === currentVersion ? "current" : "proposed");
  }, [wide]);

  const choose = (next: Showing) => {
    setShowing(next);
    const version = next === "current" ? currentVersion : compared?.ref ?? currentVersion;
    onFocus({ workflow: name, version });
  };
  const versionOfSide = (side: "current" | "proposed") => (side === "current" ? currentVersion : compared?.ref ?? currentVersion);
  const addressOf = (side: "current" | "proposed") => workflowAddress(organization.name, { workflow: name, version: versionOfSide(side) });
  const open = (side: "current" | "proposed") => (element: TappedElement) => {
    if (element.workflow !== name) return;
    onFocus({ workflow: name, version: versionOfSide(side), element: element.key });
  };
  const sides: ReadonlyArray<"current" | "proposed"> = showing === "both" ? ["current", "proposed"] : [showing === "proposed" && compared !== undefined ? "proposed" : "current"];
  useEndFullscreen({ unavailable: subSteps.length === 0 && sides.some((side) => {
    const read = side === "current" ? currentRead : proposed;
    return addressOf(side) === fullscreen?.address && (read.status === "error" || (read.status === "success" && read.data === null));
  }) });
  // The page is headed by the shown version's description; side by side, by today's.
  const describedGraph = sides[0] === "proposed" ? proposedGraph : runningGraph;
  const versionOptions = [
    { option: "current" as const, label: installed ? "Current" : "Today (main)" },
    ...(compared === undefined ? [] : [{ option: "proposed" as const, label: "Proposed" }]),
    ...(compared !== undefined && wide ? [{ option: "both" as const, label: "Side by side" }] : []),
  ];
  if (subSteps.length > 0) {
    const current = focus.version === currentVersion;
    return <SubWorkflowAtStep organization={organization} focus={focus} onFocus={onFocus} live={current && installed}
      parentRead={current ? currentRead : proposed} trail={[name]} parentSteps={[]} remaining={subSteps} dark={scheme === "dark"} wide={wide} drafts={drafts} />;
  }
  const closeComments = () => {
    drafts.clear();
    onFocus({ workflow: name, version: focus.version });
  };
  const comments = (placement: "sheet" | "side" | "over") => focus.element === undefined ? null
    : <CommentSheet organization={organization} workflow={name} version={commentVersionOf(focus.version)} element={focus.element}
      label={elementWords(focus.element)} focusComment={focus.comment} placement={placement} drafts={drafts} onClose={closeComments} />;
  const panel = focus.element === undefined || !fullscreen ? undefined : { content: comments("over"), close: closeComments };

  return (
    <YStack role="group" aria-label={"Workflow " + name}>
      <WorkflowDescription graph={describedGraph} />
      {workflow === undefined ? <Row><Value>Not installed in this organization</Value>
          <Dim>{allProposals.some((one) => one.ref === MAIN_BRANCH) ? "Today’s version is its package’s main branch. It has no tasks here." : proposalsRead.status === "pending" ? "Looking for its versions" : "No version of it is kept here."}</Dim></Row> : null}
      <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <Dim>Version</Dim>
        <Segmented name="Version" options={versionOptions} chosen={showing === "proposed" && compared === undefined ? "current" : showing} onChoose={choose} />
        {compared === undefined ? <Dim>{proposalsRead.status === "pending" ? "Looking for proposals" : "No proposed version yet."}</Dim> : <>
          <Value>{"Proposed: " + compared.title}</Value>
          {proposals.length > 1 ? <ActionButton emphasis="secondary" size="small" onPress={() => setPickingProposal(!pickingProposal)}>{pickingProposal ? "Close" : "Other proposals"}</ActionButton> : null}
          {pickingProposal ? proposals.map((one) => <ActionButton key={one.ref} emphasis={one.ref === compared.ref ? "primary" : "secondary"} size="small" role="radio" checked={one.ref === compared.ref}
            onPress={() => { setPickingProposal(false); setShowing(showing === "both" ? "both" : "proposed"); onFocus({ workflow: name, version: one.ref }); }}>{one.title}</ActionButton>) : null}
          {showing !== "current" ? <Dim>Marked on the diagram: NEW (dashed outline), REMOVED (dotted, struck through) and CHANGED (solid outline).</Dim> : null}
        </>}
      </YStack>
      <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
        {sides.map((side) => {
          const read = side === "current" ? currentRead : proposed;
          const address = addressOf(side);
          // Coming back from a sub-workflow, the diagram it was opened from takes over fullscreen.
          const startFullscreen = fullscreen !== undefined && versionOfSide(side) === focus.version;
          return <YStack key={side} flex={1} minW={wide ? 0 : "100%"} display={filling && filling.address !== address ? "none" : "flex"}
            borderRightWidth={!filling && sides.length > 1 && side === "current" ? 1 : 0} borderColor="line-color">
            {sides.length > 1 ? <Row><RowName>{side === "current" ? installed ? "Current" : "Today (main)" : "Proposed"}</RowName></Row> : null}
            {read.status === "pending" ? startFullscreen ? <FullscreenPending address={address} /> : <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
              : read.status === "error" ? <Row><ErrorText>Couldn’t load this workflow.</ErrorText></Row>
              : read.data === null ? <Row><Dim>This workflow version is unavailable.</Dim></Row>
              : <SideDiagram organization={organization} workflow={name} live={installed} side={side} dark={scheme === "dark"} graph={read.data.graph}
              address={address} startFullscreen={startFullscreen} panel={panel}
              compare={showing !== "current" && runningGraph && proposedGraph ? { current: runningGraph, proposed: proposedGraph, side } : undefined}
              panGroup={showing === "both" ? panGroup : undefined} innerGraphs={innerGraphs}
              version={versionOfSide(side)} onElement={open(side)}
              onOpenSubWorkflow={(step) => onFocus(atSubSteps({ workflow: name, version: versionOfSide(side) }, [step]))} />}
          </YStack>;
        })}
        {focus.element !== undefined && wide && !fullscreen ? <YStack w={400} shrink={0} borderLeftWidth={1} borderColor="line-color">{comments("side")}</YStack> : null}
      </XStack>
      {workflow !== undefined ? <>
        <WorkflowSummary organization={organization} workflow={workflow} graph={running} canManage={groups?.canConnect === true} />
        <WorkflowFigures workflow={workflow} requirements={requirements.status === "success" ? requirements.data : undefined} groups={groups} />
      </> : null}
      {workflow !== undefined && runningGraph !== undefined ? <WorkflowRunFigures organization={organization} workflow={name} graph={runningGraph} /> : null}
      {!wide && !fullscreen ? comments("sheet") : null}
    </YStack>
  );
}

/** What the workflow does, in its graph's own words (`description`), heading its page; nothing when it has none or only blank text. */
function WorkflowDescription({ graph }: { readonly graph: WorkflowGraph | undefined }) {
  const description = graph?.description?.trim() ?? "";
  if (description === "") return null;
  return <YStack role="group" aria-label="Description" px="4" py="3" borderBottomWidth={1} borderColor="line-color">
    <Value>{description}</Value>
  </YStack>;
}

/** One version's diagram: the running one live, or the proposal from its graphs, with its comment counts. */
function SideDiagram(props: {
  readonly organization: Organization;
  readonly workflow: string;
  /** Whether today's version runs here, so it is drawn live; otherwise it is drawn from its graph. */
  readonly live: boolean;
  readonly side: "current" | "proposed";
  readonly version: string;
  readonly dark: boolean;
  readonly address: string;
  readonly startFullscreen: boolean;
  readonly path?: WorkflowDiagramProps["path"];
  readonly panel?: WorkflowDiagramProps["panel"];
  readonly graph: WorkflowGraph;
  readonly compare?: WorkflowDiagramProps["compare"];
  readonly panGroup?: WorkflowDiagramProps["panGroup"];
  readonly innerGraphs: Readonly<Record<string, WorkflowGraph>>;
  readonly onElement: (element: TappedElement) => void;
  readonly onOpenSubWorkflow: (step: string) => void;
}) {
  const comments = useWorkflowComments(props.organization, { workflow: props.workflow, version: commentVersionOf(props.version) });
  const counts = useMemo(() => (comments.status === "success" ? commentCountsOf(comments.data) : new Map<string, number>()), [comments]);
  const { graph, compare } = props;
  const source = props.side === "current" && props.live ? { kind: "live" as const, graph }
    : { kind: "static" as const, graphs: { ...(props.side === "proposed" ? props.innerGraphs : {}), [props.workflow]: graph } };
  const subWorkflows = graph.steps.filter((step) => step.workflow !== undefined);
  return <>
    {subWorkflows.length === 0 ? null : <YStack role="group" aria-label="Sub-workflows" px="4" py="3" gap="2">
      <Dim>Sub-workflows</Dim>
      <XStack flexWrap="wrap" gap="2">
        {subWorkflows.map(({ id }) => <ActionButton key={id} emphasis="secondary" size="small"
          onPress={() => props.onOpenSubWorkflow(id)}>{`Open ${workflowWords(id)}`}</ActionButton>)}
      </XStack>
    </YStack>}
    <WorkflowDiagram workflow={props.workflow} source={source} panGroup={props.panGroup}
      {...(source.kind === "live" ? { organization: props.organization } : {})}
      {...(compare === undefined ? {} : { compare })} commentCounts={counts} onElement={props.onElement}
      startFullscreen={props.startFullscreen} path={props.path} panel={props.panel}
      onOpenSubWorkflow={props.onOpenSubWorkflow} dark={props.dark} address={props.address} />
    <WorkflowRetention graph={graph} />
  </>;
}

const retentionText = ({ days, keepAtLeastRuns }: ReturnType<typeof retentionOf>): string =>
  `${days.toLocaleString("en-US")} ${days === 1 ? "day" : "days"} · at least ${keepAtLeastRuns.toLocaleString("en-US")} ${keepAtLeastRuns === 1 ? "run" : "runs"}`;

/** Retention follows the graph displayed in this pane, including when comparing versions or opening a child. */
function WorkflowRetention({ graph }: { readonly graph: WorkflowGraph }) {
  // The platform prunes runs of code and agent steps. A sub-workflow's own graph governs its runs.
  const overrides = graph.steps.filter(({ kind, retention }) =>
    kind !== "workflow" && (retention?.days !== undefined || retention?.keepAtLeastRuns !== undefined));
  return <YStack role="group" aria-label="Retention" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
    <RowName fontSize={15}>Retention</RowName>
    <Dim>Workflow defaults</Dim>
    <Value>{retentionText(retentionOf(graph, null)) + " per step"}</Value>
    <Dim>Older runs can be pruned after their task ends.</Dim>
    {graph.events.some(({ kind }) => kind === "timer") ? <Dim>Timer tasks use the workflow values at each end state.</Dim> : null}
    {overrides.length === 0 ? null : <YStack pt="2" gap="2" borderTopWidth={1} borderColor="line-color">
      <Dim>Step overrides</Dim>
      {overrides.map(({ id }) => <YStack key={id} gap="1">
        <RowName fontSize={15}>{workflowWords(id)}</RowName>
        <Value>{retentionText(retentionOf(graph, id))}</Value>
      </YStack>)}
    </YStack>}
  </YStack>;
}

/** Resolve one step at a time, under the address's version. A child workflow never falls back to another ref. */
function SubWorkflowAtStep({ organization, focus, onFocus, live, parentRead, trail, parentSteps, remaining, dark, wide, drafts }: {
  readonly organization: Organization;
  readonly focus: WorkflowFocus;
  readonly onFocus: (focus: WorkflowFocus) => void;
  readonly live: boolean;
  readonly parentRead: OrganizationServerRead<{ readonly graph: WorkflowGraph } | null>;
  readonly trail: ReadonlyArray<string>;
  readonly parentSteps: ReadonlyArray<string>;
  readonly remaining: ReadonlyArray<string>;
  readonly dark: boolean;
  readonly wide: boolean;
  readonly drafts: CommentDrafts;
}) {
  const [step, ...rest] = remaining;
  const fullscreen = useFullscreenDiagram();
  const child = parentRead.status === "success" && parentRead.data !== null
    ? parentRead.data.graph.steps.find(({ id }) => id === step)?.workflow?.name
    : undefined;
  const registered = useRegisteredGraph(organization, live ? child : undefined);
  const proposed = useProposal(organization, live || child === undefined ? undefined : { workflow: child, ref: focus.version });
  const read = live ? registered : proposed;
  const graph = read.status === "success" && read.data !== null ? read.data.graph : undefined;
  const label = workflowWords(step ?? "") || "Sub-workflow";
  const path = [...parentSteps, step ?? ""];
  const nextTrail = [...trail, label];
  const innerGraphs = useProposedSubWorkflows(organization, rest.length === 0 && !live ? graph : undefined, focus.version);
  const address = workflowAddress(organization.name, atSubSteps(focus, path));
  const [copy, setCopy] = useState<{ readonly address: string; readonly ok: boolean }>();
  const header = useRef<TamaguiElement>(null);
  const pending = parentRead.status === "pending" || (child !== undefined && read.status === "pending");
  useEffect(() => {
    // The parent may have been scrolled down to its diagram. Bring the new address's controls into view on web.
    const node = header.current;
    if (!pending && node !== null && "scrollIntoView" in node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [address, pending]);
  const ready = child !== undefined && graph !== undefined;
  useEndFullscreen({ unavailable: !pending && !ready });
  if (graph !== undefined && rest.length > 0) {
    return <SubWorkflowAtStep key={step} organization={organization} focus={focus} onFocus={onFocus} live={live}
      parentRead={read} trail={nextTrail} parentSteps={path} remaining={rest} dark={dark} wide={wide} drafts={drafts} />;
  }
  const loadFailed = parentRead.status === "error" || (child !== undefined && read.status === "error");
  const copied = copy?.address === address ? copy.ok : undefined;
  const closeComments = () => {
    drafts.clear();
    onFocus(atSubSteps(focus, path));
  };
  const comments = focus.element === undefined || !ready ? null
    : <CommentSheet organization={organization} workflow={child} version={commentVersionOf(focus.version)}
      element={focus.element} label={elementWords(focus.element)} focusComment={focus.comment} placement={fullscreen ? "over" : wide ? "side" : "sheet"}
      drafts={drafts} onClose={closeComments} />;
  const backLabel = `‹ Back to ${trail.at(-1)}`;
  const goBack = () => onFocus(atSubSteps(focus, parentSteps));
  return <YStack role="group" aria-label={`Sub-workflow ${label}`}>
    <YStack ref={header} px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
      <Dim>{nextTrail.join(" › ")}</Dim>
      <RowName>{label}</RowName>
      <Dim>{live ? "Current" : focus.version === MAIN_BRANCH ? "Today (main)" : `Proposed · ${focus.version}`}</Dim>
      <XStack flexWrap="wrap" gap="2">
        <ActionButton emphasis="secondary" size="small" onPress={goBack}>{backLabel}</ActionButton>
        {!ready ? null : <ActionButton emphasis="secondary" size="small"
          onPress={() => void clipboard.write(address).then(() => setCopy({ address, ok: true }), () => setCopy({ address, ok: false }))}>
          {copied === true ? "Copied" : "Copy link"}
        </ActionButton>}
      </XStack>
      {copied === false ? <ErrorText mt="0" text="left">Copy failed</ErrorText> : null}
    </YStack>
    {pending ? fullscreen ? <FullscreenPending address={address} /> : <Row><Dim>Loading sub-workflow…</Dim></Row>
      : !ready ? <Row><Value>Sub-workflow unavailable</Value>
        <Dim>{loadFailed ? "Couldn’t load this sub-workflow." : "This step is unavailable in the linked version."}</Dim></Row>
        : <>
          <WorkflowDescription graph={graph} />
          {live ? <WorkflowRunFigures organization={organization} workflow={child} graph={graph} /> : null}
          <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
            <YStack flex={1} minW={wide ? 0 : "100%"}>
              <SideDiagram organization={organization} workflow={child} live={live} side={live ? "current" : "proposed"} version={focus.version}
                dark={dark} address={address} graph={graph}
                startFullscreen={fullscreen !== undefined} panel={comments === null || !fullscreen ? undefined : { content: comments, close: closeComments }}
                path={<XStack role="navigation" aria-label="Workflows shown" style={{ ...OVER_DIAGRAM, left: 0, right: 0, bottom: 0 }}
                  bg="background" borderTopWidth={1} borderColor="border-color" px="4" py="2" gap="3" items="center">
                  <ActionButton emphasis="secondary" size="small" onPress={goBack}>{backLabel}</ActionButton>
                  <Dim flex={1}>{nextTrail.join(" › ")}</Dim>
                </XStack>}
                innerGraphs={innerGraphs}
                onOpenSubWorkflow={(next) => onFocus(atSubSteps(focus, [...path, next]))}
                onElement={(element) => onFocus({ ...atSubSteps(focus, path), element: element.key })} />
            </YStack>
            {wide && comments !== null && !fullscreen ? <YStack w={400} shrink={0} borderLeftWidth={1} borderColor="line-color">{comments}</YStack> : null}
          </XStack>
          {!wide && !fullscreen ? comments : null}
        </>}
  </YStack>;
}

/** The graphs of the workflows a proposal's sub-workflow steps run, under the same ref, so the diagram opens them too. */
function useProposedSubWorkflows(organization: Organization, graph: WorkflowGraph | undefined, ref: string | undefined): Readonly<Record<string, WorkflowGraph>> {
  const [graphs, setGraphs] = useState<Readonly<Record<string, WorkflowGraph>>>({});
  const names = graph === undefined ? [] : [...new Set(graph.steps.flatMap((step) => (step.workflow === undefined ? [] : [step.workflow.name])))];
  const key = `${ref ?? ""} ${names.join(" ")}`;
  useEffect(() => {
    if (ref === undefined || names.length === 0) return setGraphs({});
    let current = true;
    void Promise.all(names.map(async (name) => [name, await readProposalGraph(organization, { workflow: name, ref }).catch(() => null)] as const)).then((found) => {
      if (!current) return;
      setGraphs(Object.fromEntries(found.flatMap(([name, inner]) => (inner === null ? [] : [[name, inner]]))));
    });
    return () => { current = false; };
  }, [key, organization.name]);
  return graphs;
}

/** The connections a workflow's resources are bound to. */
function WorkflowFigures({ workflow, requirements, groups }: {
  readonly workflow: Pick<InstalledWorkflow, "name">;
  readonly requirements?: ReadonlyArray<ResourceRequirement>;
  readonly groups?: ConnectorGroups;
}) {
  return <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
    <Dim>{workflow.name + " uses"}</Dim>
    {requirements === undefined ? <Value>{UNKNOWN}</Value> : requirements.length === 0 ? <Value>No connectors</Value>
      : requirements.map((requirement) => {
        if (requirement.status === "unbound") return <YStack key={requirement.name} gap="1">
          <Value>{`⚠ ${requirement.provider} ${requirement.type} · Not bound`}</Value>
          <Dim>{requirement.reason}</Dim>
        </YStack>;
        const candidates = groups?.categories.find(({ kind }) => kind === requirement.provider)?.connectors ?? [];
        const connector = candidates.find(({ connections }) => connections.some(({ connectionId }) => connectionId === requirement.binding.connection));
        const account = connector?.connections.find(({ connectionId }) => connectionId === requirement.binding.connection);
        const resource = account?.resources?.find(({ type, id }) => type === requirement.type && id === requirement.binding.instance);
        const accountLabel = (connector?.connections.length ?? 0) > 1 && account?.accountName ? " · " + account.accountName : "";
        const label = `${connector?.name ?? requirement.provider}${accountLabel} · ${resource?.name ?? requirement.binding.instance}`;
        const use = requirement.use;
        if (use === undefined) return <Value key={requirement.name}>{`${label} · ${UNKNOWN}`}</Value>;
        if (use.status === "unused") return <Value key={requirement.name}>{`○ ${label} · Not used yet`}</Value>;
        const at = new Date(use.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
        return <YStack key={requirement.name} gap="1">
          <Value>{`${use.status === "worked" ? "✓" : "✗"} ${label} · ${use.status === "worked" ? "Worked" : "Failed"} · ${at}`}</Value>
          {use.status === "failed" ? <Dim>{`${use.by === "step" ? "Step" : "Machine"} ${use.name} · ${use.reason}`}</Dim> : null}
        </YStack>;
      })}
  </YStack>;
}

function WorkflowOverview({ workflows, onOpen }: {
  readonly workflows: ReadonlyArray<InstalledWorkflow>;
  readonly onOpen: (workflow: string) => void;
}) {
  return <YStack role="list" aria-label="Workflows">
    {workflows.map(({ name, registered }) => {
      const tasks = registered === null ? "Not registered yet" : taskTotalText(taskTotalsOf(registered).total);
      return <DenseRow key={name} role="listitem" aria-label={name} py="0">
        <XStack role="button" tabIndex={0} aria-label={`Open ${name}, ${tasks}`} onPress={() => onOpen(name)}
          cursor="pointer" items="center" justify="space-between" gap="2" minH={44} py="2">
          <RowName shrink={1}>{name}</RowName>
          <Dim shrink={0}>{tasks} ›</Dim>
        </XStack>
      </DenseRow>;
    })}
  </YStack>;
}

function WorkflowSummary({ organization, workflow, graph, canManage }: {
  readonly organization: Organization;
  readonly workflow: InstalledWorkflow;
  readonly graph: OrganizationServerRead<{ readonly graph: WorkflowGraph } | null>;
  readonly canManage: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const figures = workflow.registered;
  const steps = figures === null || graph.status !== "success" ? undefined : graph.data === null ? [] : graph.data.graph.steps.map(({ id }) => id);
  const runs = useRecentRuns(organization, { workflow: workflow.name, steps });
  return <Row role="group" aria-label="Workflow summary">
    <RowName>{workflow.name}</RowName>
    <Dim>Package</Dim>
    <WorkflowPackage source={figures?.package} />
    {figures === null ? <Value>Not registered yet</Value> : <>
      <TaskTotal totals={taskTotalsOf(figures)} />
      {figures.runLimit !== undefined || workflow.usesAgents || workflow.usesCode ? <WorkflowLimits organization={organization} workflow={workflow.name} budgets={figures.budgets} runLimit={figures.runLimit}
        usesAgents={workflow.usesAgents} usesCode={workflow.usesCode} canManage={canManage} /> : null}
      <Dim>Ended</Dim>
      <Value>{endedText(figures.ends)}</Value>
      <Dim>Recent runs</Dim>
      {runs.status === "error" ? <ErrorText mt="0" text="left">{failureOf(runs.error)}</ErrorText>
        : graph.status === "error" ? <ErrorText mt="0" text="left">{failureOf(graph.error)}</ErrorText>
        : runs.status === "pending" ? <Spinner color="color" self="flex-start" />
        : runs.data.length === 0 ? <Value>None</Value>
        : runs.data.map((run) => <Value key={run.step + run.task + run.call}>{runText({ run, now })}</Value>)}
    </>}
  </Row>;
}

function WorkflowPackage({ source }: { readonly source: NonNullable<InstalledWorkflow["registered"]>["package"] }) {
  const [problem, setProblem] = useState<string>();
  if (source === undefined) return <Value>{UNKNOWN}</Value>;
  const repository = source.repository;
  const link = repository !== undefined && /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(repository) && !/\/\.{1,2}$/.test(repository);
  return <>
    <XStack gap="1" flexWrap="wrap">
      {link ? <Value role="link" tabIndex={0} cursor="pointer" textDecorationLine="underline"
        onPress={() => void Linking.openURL(repository).then(() => setProblem(undefined), () => setProblem("Open failed"))}>{source.name}</Value>
        : <Value>{source.name}</Value>}
      <Value>{`· ${source.version}`}</Value>
    </XStack>
    {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
  </>;
}

/**
 * A workflow's two limits, each its runs now of how many may run at once, shown only for the kind of step it has; an
 * owner lowers or raises each by one. Pressing again before the server answers does nothing.
 */
function WorkflowLimits({ organization, workflow, budgets, runLimit, usesAgents, usesCode, canManage }: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly budgets: WorkflowBudgets;
  readonly runLimit?: WorkflowRunLimit;
  readonly usesAgents: boolean;
  readonly usesCode: boolean;
  readonly canManage: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const change = async (budget: "agents" | "cpu", by: 1 | -1) => {
    if (saving) return;
    setSaving(true);
    setProblem(undefined);
    try {
      const limits = { agents: budgets.agents.limit, cpu: budgets.cpu.limit };
      await setWorkflowBudgets(organization, { workflow, budgets: { ...limits, [budget]: limits[budget] + by } });
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setSaving(false);
    }
  };
  const line = (budget: "agents" | "cpu") => {
    const words = limitText({ label: budget === "agents" ? "Agents" : "CPU", ...budgets[budget] }) + (saving ? " · Saving" : "");
    if (!canManage) return <Value key={budget}>{words}</Value>;
    const name = budget === "agents" ? "agent" : "CPU";
    return <XStack key={budget} items="center" justify="space-between" gap="2" minH={44}>
      <Value>{words}</Value>
      <XStack gap="2">
        <ActionButton emphasis="secondary" size="small" label={`Lower ${workflow}'s ${name} limit`} disabled={saving || budgets[budget].limit === 0} onPress={() => void change(budget, -1)}>−</ActionButton>
        <ActionButton emphasis="secondary" size="small" label={`Raise ${workflow}'s ${name} limit`} disabled={saving} onPress={() => void change(budget, 1)}>+</ActionButton>
      </XStack>
    </XStack>;
  };
  return <>
    <Dim>Limits</Dim>
    {runLimit === undefined ? null : <WorkflowRunLimitControls organization={organization} workflow={workflow} state={runLimit} canManage={canManage} />}
    {usesAgents ? line("agents") : null}
    {usesCode ? line("cpu") : null}
    {problem === undefined ? null : <Value>{"⚠ Couldn’t change the limit: " + problem}</Value>}
  </>;
}

function WorkflowRunLimitControls({ organization, workflow, state, canManage }: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly state: WorkflowRunLimit;
  readonly canManage: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { limit, inProgress, per, overridden } = state;
  const save = async (next: number | null) => {
    if (saving) return;
    setSaving(true);
    setProblem(undefined);
    try {
      await setWorkflowRunLimit(organization, { workflow, limit: next });
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      setSaving(false);
    }
  };
  const progress = inProgress.toLocaleString("en-US");
  const maximum = limit === null ? " · No overall limit" : " of " + limit.toLocaleString("en-US");
  return <YStack gap="1" role="group" aria-label="Run limit">
    <XStack items="center" justify="space-between" gap="2" minH={44}>
      <YStack flex={1} minW={0}><Value>{`Runs: ${progress} in progress${maximum}${saving ? " · Saving" : ""}`}</Value></YStack>
      {!canManage ? null : limit === null
        ? <ActionButton emphasis="secondary" size="small" disabled={saving} onPress={() => void save(Math.max(1, inProgress))}>Set run limit</ActionButton>
        : <XStack gap="2">
          <ActionButton emphasis="secondary" size="small" label={`Lower ${workflow}'s run limit`} disabled={saving || limit <= 1} onPress={() => void save(limit - 1)}>−</ActionButton>
          <ActionButton emphasis="secondary" size="small" label={`Raise ${workflow}'s run limit`} disabled={saving || limit >= Number.MAX_SAFE_INTEGER} onPress={() => void save(limit + 1)}>+</ActionButton>
        </XStack>}
    </XStack>
    {limit === null && per === null ? null : <Dim>At the limit, new tasks wait while admitted tasks continue.</Dim>}
    {per === null ? null : <Dim>{`Definition limit: ${per.limit.toLocaleString("en-US")} per ${per.field}`}</Dim>}
    {!canManage || !overridden ? null : <XStack>
      <ActionButton emphasis="secondary" size="small" disabled={saving} onPress={() => void save(null)}>Use definition</ActionButton>
    </XStack>}
    {problem === undefined ? null : <Value>{"⚠ Couldn’t change the run limit: " + problem}</Value>}
  </YStack>;
}

/** How each part of the total is drawn: ended solid, running striped, waiting empty, so fill tells them apart, not colour. */
type PartFill = "solid" | "striped" | "empty";

/** A fill drawn inside its box: a solid block, thin upright stripes, or nothing. The box clips the stripes. */
function Fill({ fill }: { readonly fill: PartFill }) {
  if (fill === "solid") return <YStack flex={1} bg="color" />;
  if (fill === "empty") return null;
  return <XStack flex={1} overflow="hidden" gap={3}>
    {Array.from({ length: 120 }, (_, index) => <YStack key={index} w={2} shrink={0} bg="color" />)}
  </XStack>;
}

/** A legend's sample of one part's fill. */
function Swatch({ fill }: { readonly fill: PartFill }) {
  return <XStack w={14} h={12} borderWidth={1.5} borderColor="color" overflow="hidden"><Fill fill={fill} /></XStack>;
}

/**
 * A workflow's tasks as one total, a bar stacked from its parts, ended then running then waiting, and the parts in
 * words under it; the words carry every number, the bar only their shares. With no tasks there is no bar.
 */
function TaskTotal({ totals }: { readonly totals: TaskTotals }) {
  const parts = [
    { fill: "solid" as const, tasks: totals.ended },
    { fill: "striped" as const, tasks: totals.running },
    { fill: "empty" as const, tasks: totals.waiting },
  ];
  return <>
    <RowName fontSize={15}>{taskTotalText(totals.total)}</RowName>
    {totals.total === 0 ? null : <XStack role="img" aria-label={taskPartsText(totals)} h={16} borderWidth={1.5} borderColor="color" rounded={4} overflow="hidden">
      {parts.filter(({ tasks }) => tasks > 0).map(({ fill, tasks }, index) =>
        <XStack key={fill} flex={tasks} borderLeftWidth={index === 0 ? 0 : 1.5} borderColor="color"><Fill fill={fill} /></XStack>)}
    </XStack>}
    <XStack items="center" gap="1" flexWrap="wrap">
      <Swatch fill="solid" /><Value>{totals.ended.toLocaleString("en-US")} ended ·</Value>
      <Swatch fill="striped" /><Value>{totals.running.toLocaleString("en-US")} running ·</Value>
      <Swatch fill="empty" /><Value>{totals.waiting.toLocaleString("en-US")} waiting</Value>
    </XStack>
  </>;
}

/** Both run summaries use the same live stats from the installed graph's steps. */
function WorkflowRunFigures({ organization, workflow, graph }: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly graph: WorkflowGraph;
}) {
  const steps = graph.steps.map(({ id }) => id);
  const stats = useStepRunStats(organization, { workflow, steps });
  const stops = stats.status === "success" ? whereRunsStopped({ steps, lines: graph.lines, stats: stats.data }) : undefined;
  const outputs = stats.status === "success" ? runOutputs(stats.data) : undefined;
  return <><YStack role="group" aria-label="Where runs stopped" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
    <RowName fontSize={15}>Where runs stopped</RowName>
    {stats.status === "error" ? <ErrorText mt="0" text="left">{failureOf(stats.error)}</ErrorText>
      : stops === undefined ? <Spinner color="color" self="flex-start" /> : <>
        <Value>{mostStoppedText({ most: mostStopped(stops), anyRuns: stops.some(({ runs }) => runs > 0) })}</Value>
        {stops.map((step) => {
          const reasons = stopReasonsText(step);
          return <YStack key={step.step} role="listitem" aria-label={step.step} borderTopWidth={1} borderColor="line-color" pt="2" gap="1">
            <RowName fontSize={15}>{step.step}</RowName>
            <Value>{stepStopsText(step)}</Value>
            {reasons === undefined ? null : <Value>{reasons}</Value>}
            {step.medianSeconds === undefined ? null : <Dim>{medianText(step.medianSeconds)}</Dim>}
          </YStack>;
        })}
        <Dim>Every run the server keeps</Dim>
      </>}
  </YStack>
  <YStack role="group" aria-label="What runs produced" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
    <RowName fontSize={15}>What runs produced</RowName>
    {stats.status === "error" ? <ErrorText mt="0" text="left">Run figures unavailable</ErrorText>
      : outputs === undefined ? <Dim>Loading run figures…</Dim> : <>
        <Value>{runOutputsText(outputs)}</Value>
        {outputs.steps.length === 0 ? null : <>
          <YStack role="list" gap="2">
            {outputs.steps.map(({ step, endStates, filesWritten }) =>
              <YStack key={step} role="listitem" aria-label={step} borderTopWidth={1} borderColor="line-color" pt="2" gap="1">
                <RowName fontSize={15}>{step}</RowName>
                {endStates.map((endState) => <Value key={endState.endState}>{runOutputText(endState)}</Value>)}
                {filesWritten === 0 ? null : <Value>{fileWritesText(filesWritten)}</Value>}
              </YStack>
            )}
          </YStack>
          <Dim>Every run the server keeps</Dim>
        </>}
      </>}
  </YStack>
  {graph.steps.some(({ kind }) => kind === "agent") ? <WorkflowAgentQueues organization={organization} workflow={workflow} graph={graph} /> : null}
  </>;
}
