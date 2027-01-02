import { Array as Arr, Option, pipe } from "effect";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Platform, useWindowDimensions } from "react-native";
import * as Linking from "expo-linking";
import { api } from "@jive-sh/server-client";
import { retentionOf, workflowRetentionOf, type WorkflowGraph } from "@jive-sh/workflow-platform";
import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { workflowWords } from "@jive-sh/workflow-platform/dashboard/words.ts";
import type { TamaguiElement } from "@tamagui/core";
import { withoutRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { useElementRef } from "../elementRef";
import { ignore } from "../ignore";
import { dataOf, hasData, type LiveRead, useLiveQuery, useSameList } from "../liveQueries";
import { addDependency, useCanInstall, useDependencyAdditions, type DependencyCommit } from "../organizationDependenciesData";
import { useOrganizationConnectorGroups, type ConnectorGroups } from "../organizationConnectorsData";
import { ORGANIZATION_DEPENDENCY_ADD_ENABLED } from "../organizationDependencyAdd";
import {
  commentCountsOf,
  commentVersionOf,
  setWorkflowBudgets,
  setWorkflowRunLimit,
  useInstalledWorkflows,
  useOrganizationWorkflowPause,
  useProposal,
  useProposals,
  useRegisteredGraph,
  useWorkflowComments,
  useWorkflowProposals,
  useWorkflowRequirements,
  type DrawnWorkflow,
  type InstalledWorkflow,
  type PackageSource,
  type ProposalSummary,
  type ResourceRequirement,
  type WorkflowBudgets,
  type WorkflowRunLimit,
} from "../organizationWorkflowView";
import { useRecentRuns, useStepRunStats } from "../organizationWorkflowRuns";
import { getMostStopped, partlyCountedSteps, runOutputs, whereRunsStopped } from "../workflowRuns";
import { useWorkflowCatalog, workflowPrefix } from "../organizationWorkflowsData";
import { CURRENT_VERSION, currentWorkflow, type WorkflowFocus } from "../place";
import { pathOfPlace } from "../place/parse";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { useAppearance } from "../theme";
import { ErrorText, SmallButton, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { DropdownBelow, type DropdownOption } from "../theme/Dropdown";
import { DenseRow, Dim, Row, RowName, Segmented } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { WorkflowDiagram, type DiagramPanel, type TappedElement, type WorkflowComparison, type WorkflowGraphs } from "../workflowDiagram";
import { OVER_DIAGRAM, useEndFullscreen, useEndFullscreenWithPage, useFullscreenDiagram } from "../workflowDiagram/fullscreen";
import { FullscreenPending } from "../workflowDiagram/FullscreenPending";
import { AddConnector, CommitLink } from "./AddConnector";
import { CommentSheet, type CommentDrafts } from "./CommentSheet";
import { elementWords } from "./elementWords";
import { OrganizationSpendingLimit } from "./OrganizationSpendingLimit";
import { OrganizationWorkflowPause } from "./OrganizationWorkflowPause";
import { UNKNOWN } from "./deviceTexts";
import { inPlace, WorkflowErrorBoundary, WORKFLOWS_PROBLEM } from "./WorkflowErrorBoundary";
import { WorkflowSetup, type NeededConnector, type OfferedPackage } from "./WorkflowSetup";
import { WorkflowAgentQueues } from "./WorkflowAgentQueues";
import {
  endedText,
  fileWritesText,
  getStopReasonsText,
  keptRunsText,
  limitText,
  medianText,
  mostStoppedText,
  nextIosAnnouncement,
  runFiguresStatusText,
  runOutputText,
  runOutputsText,
  runText,
  stepStopsText,
  taskPartsText,
  taskTotalText,
  taskTotalsOf,
  type TaskTotals,
} from "./workflowRunTexts";

const addLabel = "+ Add workflow";
const allLabel = "All workflows";

/** The ref of a workflow package's main branch, the version that stands for today's when the workflow isn't installed. */
const MAIN_BRANCH = "main";

/** Wide enough to draw the current and proposed versions side by side, and the comments beside the diagram. */
const WIDE = 1000;

const workflowAddress = (organization: string, focus: WorkflowFocus) =>
  `https://jive.sh${pathOfPlace({ page: "organization", name: organization, tab: "workflows", maybeConnector: Option.none(), maybeWorkflow: Option.some(focus) })}`;

/** Changing the path takes the address to a diagram, clearing any open comment. */
const atSubSteps = ({ workflow, version }: Pick<WorkflowFocus, "workflow" | "version">, subSteps: ReadonlyArray<string>): WorkflowFocus => ({
  ...currentWorkflow(workflow),
  version,
  subSteps,
});
/** The same diagram with an element's comments open. */
const atElement = (focus: WorkflowFocus, element: string): WorkflowFocus => ({ ...focus, maybeElement: Option.some(element), maybeComment: Option.none() });

/** A published package Jive's catalog hasn't read yet. */
const pendingPackage = (name: string): OfferedPackage => ({ name, status: "pending", workflows: [] });

const canConnectIn = (maybeGroups: Option.Option<ConnectorGroups>): boolean => Option.exists(maybeGroups, ({ canConnect }) => canConnect);

export function OrganizationWorkflows({
  organization,
  maybeFocus,
  onFocusChange,
  layout,
}: {
  readonly organization: Organization;
  /** The open workflow, none for the list of them. */
  readonly maybeFocus: Option.Option<WorkflowFocus>;
  readonly onFocusChange: (maybeFocus: Option.Option<WorkflowFocus>) => void;
  readonly layout: (selector: Content, content: Content, showingDiagram: boolean) => Content;
}) {
  const { name } = organization;
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const read = useInstalledWorkflows(organization);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The connector being added for a workflow that needs it. */
  const [maybeConnector, setConnector] = useState(Option.none<NeededConnector>());
  const maybeGroups = dataOf(useOrganizationConnectorGroups({ organization, enabled: true }));
  const canConnect = canConnectIn(maybeGroups);
  const canAdd = ORGANIZATION_DEPENDENCY_ADD_ENABLED && canConnect;
  const showAdd = canAdd && adding;
  const availability = useCanInstall({ organization, maybeGroups, enabled: showAdd });
  const publicIndex = useLiveQuery(api.packageIndex.list, showAdd ? { kind: "workflow" } : "skip");
  const maybeCatalog = dataOf(useWorkflowCatalog({ name, enabled: showAdd }));
  const workflows = hasData(read) ? read.data : [];
  const maybeOpenName = Option.map(maybeFocus, ({ workflow }) => workflow);
  const maybeChosen = Arr.findFirst(workflows, (workflow) => Option.contains(maybeOpenName, workflow.name));
  const inFlight = useRef(false);
  const [maybeReceipt, setReceipt] = useState(Option.none<DependencyCommit>());
  const additions = useDependencyAdditions({ organization, enabled: showAdd && Option.isSome(maybeReceipt) });
  const isDeployed = (receipt: DependencyCommit) =>
    Option.exists(dataOf(additions), (newest) => Option.exists(Option.fromUndefinedOr(newest.get(receipt.package)), ({ deployed }) => deployed));
  const close = () => {
    if (inFlight.current) return;
    setAdding(false);
    setReceipt(Option.none());
  };
  const install = async ({ packageName }: { readonly packageName: string }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setReceipt(Option.some(await withoutRestart("save", () => addDependency({ organization, name: packageName }))));
    } finally {
      inFlight.current = false;
    }
  };

  const select = (maybeWorkflow: Option.Option<string>) => {
    onFocusChange(Option.map(maybeWorkflow, currentWorkflow));
    setOpen(false);
    close();
  };
  const optionOf = (option: Pick<DropdownOption, "key" | "label" | "selected" | "onPress">): DropdownOption => ({
    ...option,
    maybeDetail: Option.none(),
    accent: false,
  });
  const options = [
    optionOf({ key: "all", label: allLabel, selected: !showAdd && Option.isNone(maybeFocus), onPress: () => select(Option.none()) }),
    ...workflows.map((workflow) =>
      optionOf({
        key: "workflow:" + workflow.name,
        label: workflow.name,
        selected: !showAdd && Option.contains(maybeOpenName, workflow.name),
        onPress: () => select(Option.some(workflow.name)),
      }),
    ),
    ...(canAdd
      ? [
          optionOf({
            key: "add-workflow",
            label: addLabel,
            selected: showAdd,
            onPress: () => {
              setAdding(true);
              setOpen(false);
            },
          }),
        ]
      : []),
  ];

  const back = () => setConnector(Option.none());
  const maybePackages = Option.map(dataOf(publicIndex), (published) =>
    published
      .filter(({ name }) => name.startsWith(workflowPrefix))
      .map(({ name }) =>
        pipe(
          maybeCatalog,
          Option.flatMap(({ packages }) => Arr.findFirst(packages, (item) => item.name === name)),
          Option.getOrElse(() => pendingPackage(name)),
        ),
      ),
  );
  const shown = !showAdd ? Option.getOrElse(maybeOpenName, () => allLabel) : Option.isNone(maybeConnector) ? addLabel : "+ Add connector";
  const selector = (
    <DropdownBelow
      // The organization selector's strip and the organization's tabs.
      moreStrips={2}
      label="Organization workflow"
      listLabel="Organization workflows"
      shown={shown}
      maybeShownDetail={Option.none()}
      open={open}
      onToggle={() => {
        if (Option.isSome(maybeConnector) || inFlight.current) return;
        setOpen(!open);
      }}
      options={options}
    />
  );
  const addingContent = () => (
    <>
      <YStack display={!open && Option.isNone(maybeConnector) && Option.isNone(maybeReceipt) ? "flex" : "none"}>
        <WorkflowSetup
          maybePackages={maybePackages}
          canManage={canAdd}
          maybeGroups={maybeGroups}
          maybeCatalogProblem={
            publicIndex._tag === "Failed" ? Option.some(formatFailure(publicIndex.error, "Couldn’t load available workflows.")) : Option.none()
          }
          onConnector={(needed) => setConnector(Option.some(needed))}
          onCancel={close}
          onAdd={install}
          availability={availability}
        />
      </YStack>
      {drawSome(maybeConnector, ({ kind, workflowLabel, needs }) =>
        Option.match(
          Option.filter(maybeGroups, () => canConnect),
          {
            onSome: ({ categories }) => (
              <AddConnector
                organization={organization}
                groups={categories}
                initialKind={kind}
                needs={needs}
                availability={availability}
                cancelLabel={"Back to " + workflowLabel}
                onCancel={back}
                onConnected={back}
              />
            ),
            onNone: () => (
              <Row>
                <Dim>
                  {Option.isNone(maybeGroups)
                    ? userError(
                        "Couldn’t add a connector right now.",
                        "This organization’s connectors aren’t loaded yet.",
                        "Go back and try again in a moment.",
                      )
                    : userError(
                        "Couldn’t add a connector.",
                        "Only organization owners can add connectors.",
                        "Ask an organization owner to add this connector.",
                      )}
                </Dim>
                <SmallButton emphasis="secondary" onPress={back}>
                  {"Back to " + workflowLabel}
                </SmallButton>
              </Row>
            ),
          },
        ),
      )}
    </>
  );
  const receiptContent = (receipt: DependencyCommit) => (
    <YStack px="4" py="3" gap="3">
      <RowName>{receipt.package}</RowName>
      <Value>{isDeployed(receipt) ? "Deployed" : "Deploying"}</Value>
      <CommitLink commit={receipt} />
      <SmallButton emphasis="secondary" onPress={close}>
        Close
      </SmallButton>
    </YStack>
  );
  const listContent = () => {
    if (open) return <></>;
    if (read._tag === "Failed")
      return (
        <Row>
          <ErrorText mt="0" text="left">
            {formatFailure(read.error, "Couldn’t load workflows.")}
          </ErrorText>
        </Row>
      );
    if (read._tag === "Loading")
      return (
        <Row items="center" borderBottomWidth={0}>
          <Spinner color="color" />
        </Row>
      );
    return Option.match(maybeFocus, {
      onNone: () =>
        workflows.length === 0 ? (
          <Row>
            <Dim>None</Dim>
          </Row>
        ) : (
          <WorkflowOverview workflows={workflows} onOpen={(workflow) => select(Option.some(workflow))} />
        ),
      onSome: (focus) => (
        <WorkflowErrorBoundary key={focus.workflow} {...WORKFLOWS_PROBLEM} layout={inPlace}>
          <OpenWorkflow
            organization={organization}
            name={focus.workflow}
            maybeWorkflow={maybeChosen}
            maybeGroups={maybeGroups}
            focus={focus}
            onFocus={(next) => onFocusChange(Option.some(next))}
          />
        </WorkflowErrorBoundary>
      ),
    });
  };
  const content = (
    <>
      {!showAdd && !open && Option.isNone(maybeFocus) && Option.isSome(Option.fromUndefinedOr(organization.convexServer)) && (
        <OrganizationWorkflowControls organization={organization} canManage={canConnect} />
      )}
      {!showAdd
        ? listContent()
        : Option.match(
            Option.filter(maybeReceipt, () => !open),
            { onNone: addingContent, onSome: receiptContent },
          )}
    </>
  );
  // Comments beside the diagram scroll with the page, and a field in them needs Android's own scrolling. A sheet is over the page.
  const showingDiagram = !open && !showAdd && hasData(read) && Option.exists(maybeFocus, ({ maybeElement }) => !wide || Option.isNone(maybeElement));
  return layout(selector, content, showingDiagram);
}

function OrganizationWorkflowControls({ organization, canManage }: { readonly organization: Organization; readonly canManage: boolean }) {
  const admission = useOrganizationWorkflowPause(organization);
  return (
    <>
      <WorkflowErrorBoundary
        message="Workflow admission couldn’t open. An unexpected display error interrupted this section. Select Retry to reload it."
        retryLabel="Retry workflow admission"
        layout={inPlace}
      >
        <OrganizationWorkflowPause organization={organization} canManage={canManage} read={admission} />
      </WorkflowErrorBoundary>
      <WorkflowErrorBoundary
        message="The spending limit couldn’t open. An unexpected display error interrupted this section. Select Retry to reload it."
        retryLabel="Retry spending limit"
        layout={inPlace}
      >
        <OrganizationSpendingLimit organization={organization} canManage={canManage} admissionOpen={hasData(admission) && !admission.data} />
      </WorkflowErrorBoundary>
    </>
  );
}

/** What the version switch shows: the version running, a proposal, or both beside each other. */
type Showing = "current" | "proposed" | "both";
type Side = "current" | "proposed";

/** The graph a read found, none while it is loading, failed, or the version isn't kept. */
const getGraph = (read: LiveRead<Option.Option<DrawnWorkflow>>): Option.Option<WorkflowGraph> =>
  pipe(
    dataOf(read),
    Option.flatten,
    Option.map(({ graph }) => graph),
  );

/**
 * One workflow: its description first, then its diagram, current or proposed, with comments on its elements, then its
 * tasks now and what it uses.
 * A workflow the organization doesn't install (no `maybeWorkflow`) has no tasks; its proposal under `main`, the workflow
 * package's main branch, stands for today's version, and the others are compared with it.
 */
function OpenWorkflow({
  organization,
  name,
  maybeWorkflow,
  maybeGroups,
  focus,
  onFocus,
}: {
  readonly organization: Organization;
  readonly name: string;
  readonly maybeWorkflow: Option.Option<InstalledWorkflow>;
  readonly maybeGroups: Option.Option<ConnectorGroups>;
  readonly focus: WorkflowFocus;
  readonly onFocus: (focus: WorkflowFocus) => void;
}) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const maybeFullscreen = useFullscreenDiagram();
  const isFullscreen = Option.isSome(maybeFullscreen);
  useEndFullscreenWithPage();
  // In the app a fullscreen diagram fills the page, so what is beside it makes room. A browser draws it above the page.
  const maybeFilling = Platform.OS === "web" ? Option.none() : maybeFullscreen;
  const [drafts] = useState<CommentDrafts>(() => new Map());
  const { scheme } = useAppearance();
  const installed = Option.isSome(maybeWorkflow);
  const maybeInstalledName = installed ? Option.some(name) : Option.none();
  const requirements = useWorkflowRequirements(organization, maybeInstalledName);
  const proposalsRead = useWorkflowProposals(organization, name);
  const allProposals = hasData(proposalsRead) ? proposalsRead.data : [];
  /** Today's version: the running one, or for a workflow not installed here, its package's main branch. */
  const currentVersion = installed ? CURRENT_VERSION : MAIN_BRANCH;
  const isCurrent = focus.version === currentVersion;
  const proposals = allProposals.filter((one) => one.ref !== currentVersion);
  const { subSteps } = focus;
  const isAtSubStep = subSteps.length > 0;
  const [panGroup] = useState<DiagramPanGroup>(() => new Set());
  const [showing, setShowing] = useState<Showing>(isCurrent ? "current" : "proposed");
  // The proposal compared: the one the address names, else the newest.
  const maybeCompared: Option.Option<ProposalSummary> = Option.orElse(
    Arr.findFirst(proposals, (one) => one.ref === focus.version),
    () => Arr.head(proposals),
  );
  const maybeComparedRef = Option.map(maybeCompared, ({ ref }) => ref);
  const comparedVersion = Option.getOrElse(maybeComparedRef, () => currentVersion);
  // A sub-workflow address names an exact proposal even if another is listed as the newest.
  const maybeProposalRef = isAtSubStep && !isCurrent ? Option.some(focus.version) : maybeComparedRef;
  const proposed = useProposal(
    organization,
    Option.map(maybeProposalRef, (ref) => ({ workflow: name, ref })),
  );
  const running = useRegisteredGraph(organization, maybeInstalledName);
  const main = useProposal(organization, installed ? Option.none() : Option.some({ workflow: name, ref: MAIN_BRANCH }));
  const currentRead = installed ? running : main;
  const maybeProposedGraph = getGraph(proposed);
  const maybeRunningGraph = getGraph(currentRead);
  const innerGraphs = useProposedSubWorkflows(organization, isAtSubStep ? Option.none() : maybeProposedGraph, maybeProposalRef);
  const [pickingProposal, setPickingProposal] = useState(false);

  // The address names one version; the switch follows it, and "both" keeps the proposal it compares.
  const followVersion = useEffectEvent(() => {
    if (isCurrent && showing === "proposed") setShowing("current");
    if (!isCurrent && showing === "current") setShowing("proposed");
  });
  useEffect(() => {
    followVersion();
  }, [focus.version]);
  const fitWidth = useEffectEvent(() => {
    if (!wide && showing === "both") setShowing(isCurrent ? "current" : "proposed");
  });
  useEffect(() => {
    fitWidth();
  }, [wide]);

  const versionOfSide = (side: Side) => (side === "current" ? currentVersion : comparedVersion);
  const focusOf = (side: Side) => atSubSteps({ workflow: name, version: versionOfSide(side) }, []);
  const addressOf = (side: Side) => workflowAddress(organization.name, focusOf(side));
  const readOf = (side: Side) => (side === "current" ? currentRead : proposed);
  const choose = (next: Showing) => {
    setShowing(next);
    onFocus(focusOf(next === "current" ? "current" : "proposed"));
  };
  const open = (side: Side) => (element: TappedElement) => {
    if (element.workflow === name) onFocus(atElement(focusOf(side), element.key));
  };
  const shownVersion = showing === "proposed" && Option.isNone(maybeCompared) ? "current" : showing;
  const sides: ReadonlyArray<Side> = shownVersion === "both" ? ["current", "proposed"] : [shownVersion];
  useEndFullscreen({
    unavailable:
      !isAtSubStep &&
      sides.some((side) => {
        const read = readOf(side);
        return (
          Option.exists(maybeFullscreen, ({ address }) => address === addressOf(side)) &&
          (read._tag === "Failed" || (hasData(read) && Option.isNone(read.data)))
        );
      }),
  });
  // The page is headed by the shown version's description; side by side, by today's.
  const maybeDescribedGraph = shownVersion === "proposed" ? maybeProposedGraph : maybeRunningGraph;
  const currentLabel = installed ? "Current" : "Today (main)";
  const versionOptions = [
    { option: "current" as const, label: currentLabel },
    ...(Option.isNone(maybeCompared) ? [] : [{ option: "proposed" as const, label: "Proposed" }]),
    ...(Option.isSome(maybeCompared) && wide ? [{ option: "both" as const, label: "Side by side" }] : []),
  ];
  if (Arr.isReadonlyArrayNonEmpty(subSteps)) {
    return (
      <SubWorkflowAtStep
        organization={organization}
        focus={focus}
        onFocus={onFocus}
        live={isCurrent && installed}
        parentRead={isCurrent ? currentRead : proposed}
        trail={[name]}
        parentSteps={[]}
        remaining={subSteps}
        dark={scheme === "dark"}
        wide={wide}
        drafts={drafts}
      />
    );
  }
  const closeComments = () => {
    drafts.clear();
    onFocus(atSubSteps(focus, []));
  };
  const drawComments = (placement: "sheet" | "side" | "over") => (element: string) => (
    <CommentSheet
      organization={organization}
      workflow={name}
      version={commentVersionOf(focus.version)}
      element={element}
      label={elementWords(element, isCurrent ? maybeRunningGraph : maybeProposedGraph)}
      maybeFocusComment={focus.maybeComment}
      placement={placement}
      drafts={drafts}
      onClose={closeComments}
    />
  );
  const maybePanel = pipe(
    focus.maybeElement,
    Option.filter(() => isFullscreen),
    Option.map((element): DiagramPanel => ({ content: drawComments("over")(element), close: closeComments })),
  );
  const maybeCompare = showing === "current" ? Option.none() : Option.all({ current: maybeRunningGraph, proposed: maybeProposedGraph });

  return (
    <YStack role="group" aria-label={"Workflow " + name}>
      <WorkflowDescription maybeGraph={maybeDescribedGraph} />
      {!installed && (
        <Row>
          <Value>Not installed in this organization</Value>
          <Dim>
            {allProposals.some((one) => one.ref === MAIN_BRANCH)
              ? "Today’s version is its package’s main branch. It has no tasks here."
              : proposalsRead._tag === "Loading"
                ? "Looking for its versions"
                : "No version of it is kept here."}
          </Dim>
        </Row>
      )}
      <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <Dim>Version</Dim>
        <Segmented name="Version" options={versionOptions} chosen={shownVersion} onChoose={choose} />
        {Option.match(maybeCompared, {
          onNone: () => <Dim>{proposalsRead._tag === "Loading" ? "Looking for proposals" : "No proposed version yet."}</Dim>,
          onSome: (compared) => (
            <>
              <Value>{"Proposed: " + compared.title}</Value>
              {proposals.length > 1 && (
                <SmallButton emphasis="secondary" onPress={() => setPickingProposal(!pickingProposal)}>
                  {pickingProposal ? "Close" : "Other proposals"}
                </SmallButton>
              )}
              {pickingProposal &&
                proposals.map((one) => (
                  <SmallButton
                    key={one.ref}
                    emphasis={one.ref === compared.ref ? "primary" : "secondary"}
                    role="radio"
                    aria-checked={one.ref === compared.ref}
                    onPress={() => {
                      setPickingProposal(false);
                      setShowing(showing === "both" ? "both" : "proposed");
                      onFocus(atSubSteps({ workflow: name, version: one.ref }, []));
                    }}
                  >
                    {one.title}
                  </SmallButton>
                ))}
              {showing !== "current" && <Dim>Marked on the diagram: NEW (dashed outline), REMOVED (dotted, struck through) and CHANGED (solid outline).</Dim>}
            </>
          ),
        })}
      </YStack>
      <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
        {sides.map((side) => {
          const read = readOf(side);
          const address = addressOf(side);
          // Coming back from a sub-workflow, the diagram it was opened from takes over fullscreen.
          const startFullscreen = isFullscreen && versionOfSide(side) === focus.version;
          const drawGraph = ({ graph }: DrawnWorkflow) => (
            <SideDiagram
              organization={organization}
              workflow={name}
              live={installed}
              side={side}
              dark={scheme === "dark"}
              graph={graph}
              address={address}
              startFullscreen={startFullscreen}
              path={<></>}
              maybePanel={maybePanel}
              maybeCompare={Option.map(maybeCompare, (graphs) => ({ ...graphs, side, otherGraphs: {} }))}
              maybePanGroup={showing === "both" ? Option.some(panGroup) : Option.none()}
              innerGraphs={innerGraphs}
              version={versionOfSide(side)}
              onElement={open(side)}
              onOpenSubWorkflow={(step) => onFocus(atSubSteps(focusOf(side), [step]))}
            />
          );
          return (
            <YStack
              key={side}
              flex={1}
              minW={wide ? 0 : "100%"}
              display={Option.exists(maybeFilling, (filling) => filling.address !== address) ? "none" : "flex"}
              borderRightWidth={Option.isNone(maybeFilling) && sides.length > 1 && side === "current" ? 1 : 0}
              borderColor="line-color"
            >
              {sides.length > 1 && (
                <Row>
                  <RowName>{side === "current" ? currentLabel : "Proposed"}</RowName>
                </Row>
              )}
              {read._tag === "Loading" ? (
                startFullscreen ? (
                  <FullscreenPending address={address} />
                ) : (
                  <Row items="center" borderBottomWidth={0}>
                    <Spinner color="color" />
                  </Row>
                )
              ) : read._tag === "Failed" ? (
                <Row>
                  <ErrorText mt="0" text="left">
                    {formatFailure(read.error, "Couldn’t load this workflow.")}
                  </ErrorText>
                </Row>
              ) : (
                Option.match(read.data, {
                  onNone: () => (
                    <Row>
                      <Dim>This workflow version is unavailable.</Dim>
                    </Row>
                  ),
                  onSome: drawGraph,
                })
              )}
            </YStack>
          );
        })}
        {wide &&
          !isFullscreen &&
          drawSome(focus.maybeElement, (element) => (
            <YStack w={400} shrink={0} borderLeftWidth={1} borderColor="line-color">
              {drawComments("side")(element)}
            </YStack>
          ))}
      </XStack>
      {drawSome(maybeWorkflow, (workflow) => (
        <>
          <WorkflowSummary organization={organization} workflow={workflow} running={running} canManage={canConnectIn(maybeGroups)} />
          <WorkflowFigures name={workflow.name} maybeRequirements={dataOf(requirements)} maybeGroups={maybeGroups} />
        </>
      ))}
      {installed && drawSome(maybeRunningGraph, (graph) => <WorkflowRunFigures organization={organization} workflow={name} graph={graph} />)}
      {!wide && !isFullscreen && drawSome(focus.maybeElement, drawComments("sheet"))}
    </YStack>
  );
}

/** What the workflow does, in its graph's own words (`description`), heading its page; nothing when it has none or only blank text. */
const WorkflowDescription = ({ maybeGraph }: { readonly maybeGraph: Option.Option<WorkflowGraph> }) =>
  drawSome(
    pipe(
      maybeGraph,
      Option.flatMap((graph) => Option.fromUndefinedOr(graph.description)),
      Option.map((description) => description.trim()),
      Option.filter((description) => description !== ""),
    ),
    (description) => (
      <YStack role="group" aria-label="Description" px="4" py="3" borderBottomWidth={1} borderColor="line-color">
        <Value>{description}</Value>
      </YStack>
    ),
  );

/** One version's diagram: the running one live, or the proposal from its graphs, with its comment counts. */
function SideDiagram({
  organization,
  workflow,
  live,
  side,
  version,
  dark,
  address,
  startFullscreen,
  path,
  maybePanel,
  graph,
  maybeCompare,
  maybePanGroup,
  innerGraphs,
  onElement,
  onOpenSubWorkflow,
}: {
  readonly organization: Organization;
  readonly workflow: string;
  /** Whether today's version runs here, so it is drawn live; otherwise it is drawn from its graph. */
  readonly live: boolean;
  readonly side: Side;
  readonly version: string;
  readonly dark: boolean;
  readonly address: string;
  readonly startFullscreen: boolean;
  /** Where a sub-workflow is and the way back, drawn over a fullscreen diagram. */
  readonly path: Content;
  readonly maybePanel: Option.Option<DiagramPanel>;
  readonly graph: WorkflowGraph;
  readonly maybeCompare: Option.Option<WorkflowComparison>;
  readonly maybePanGroup: Option.Option<DiagramPanGroup>;
  readonly innerGraphs: WorkflowGraphs;
  readonly onElement: (element: TappedElement) => void;
  readonly onOpenSubWorkflow: (step: string) => void;
}) {
  const comments = useWorkflowComments(organization, { workflow, version: commentVersionOf(version) });
  const counts = useMemo(() => (hasData(comments) ? commentCountsOf(comments.data) : new Map<string, number>()), [comments]);
  const source =
    side === "current" && live
      ? { kind: "live" as const, graph }
      : { kind: "static" as const, graphs: { ...(side === "proposed" ? innerGraphs : {}), [workflow]: graph } };
  const subWorkflows = graph.steps.filter((step) => Option.isSome(Option.fromUndefinedOr(step.workflow)));
  return (
    <>
      {subWorkflows.length > 0 && (
        <YStack role="group" aria-label="Sub-workflows" px="4" py="3" gap="2">
          <Dim>Sub-workflows</Dim>
          <XStack flexWrap="wrap" gap="2">
            {subWorkflows.map(({ id }) => (
              <SmallButton key={id} emphasis="secondary" onPress={() => onOpenSubWorkflow(id)}>{`Open ${workflowWords(id)}`}</SmallButton>
            ))}
          </XStack>
        </YStack>
      )}
      <WorkflowDiagram
        workflow={workflow}
        source={source}
        maybePanGroup={maybePanGroup}
        maybeOrganization={source.kind === "live" ? Option.some(organization) : Option.none()}
        maybeCompare={maybeCompare}
        commentCounts={counts}
        onElement={onElement}
        startFullscreen={startFullscreen}
        path={path}
        maybePanel={maybePanel}
        maybeOnOpenSubWorkflow={Option.some(onOpenSubWorkflow)}
        dark={dark}
        address={address}
      />
      <WorkflowRetention graph={graph} />
    </>
  );
}

const retentionText = ({ days, keepAtLeastRuns }: ReturnType<typeof retentionOf>): string =>
  `${days.toLocaleString("en-US")} ${days === 1 ? "day" : "days"} · at least ${keepAtLeastRuns.toLocaleString("en-US")} ${keepAtLeastRuns === 1 ? "run" : "runs"}`;

type GraphStep = WorkflowGraph["steps"][number];
/** Whether a step keeps its runs otherwise than the workflow. */
const overridesRetention = (step: GraphStep): boolean =>
  Option.exists(
    Option.fromUndefinedOr(step.retention),
    (retention) => Option.isSome(Option.fromUndefinedOr(retention.days)) || Option.isSome(Option.fromUndefinedOr(retention.keepAtLeastRuns)),
  );

/** Retention follows the graph displayed in this pane, including when comparing versions or opening a child. */
function WorkflowRetention({ graph }: { readonly graph: WorkflowGraph }) {
  // The platform prunes runs of code and agent steps. A sub-workflow's own graph governs its runs.
  const overrides = graph.steps.filter((step) => step.kind !== "workflow" && overridesRetention(step));
  return (
    <YStack role="group" aria-label="Retention" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
      <RowName fontSize={15}>Retention</RowName>
      <Dim>Workflow defaults</Dim>
      <Value>{retentionText(workflowRetentionOf(graph)) + " per step"}</Value>
      <Dim>Older runs can be pruned after their task ends.</Dim>
      {graph.events.some(({ kind }) => kind === "timer") && <Dim>Timer tasks use the workflow values at each end state.</Dim>}
      {overrides.length > 0 && (
        <YStack pt="2" gap="2" borderTopWidth={1} borderColor="line-color">
          <Dim>Step overrides</Dim>
          {overrides.map(({ id }) => (
            <YStack key={id} gap="1">
              <RowName fontSize={15}>{workflowWords(id)}</RowName>
              <Value>{retentionText(retentionOf(graph, id))}</Value>
            </YStack>
          ))}
        </YStack>
      )}
    </YStack>
  );
}

/** The workflow a step runs, none for a step that runs code or an agent. */
const getChild = (step: GraphStep): Option.Option<string> => Option.map(Option.fromUndefinedOr(step.workflow), ({ name }) => name);

/** Resolve one step at a time, under the address's version. A child workflow never falls back to another ref. */
function SubWorkflowAtStep({
  organization,
  focus,
  onFocus,
  live,
  parentRead,
  trail,
  parentSteps,
  remaining,
  dark,
  wide,
  drafts,
}: {
  readonly organization: Organization;
  readonly focus: WorkflowFocus;
  readonly onFocus: (focus: WorkflowFocus) => void;
  readonly live: boolean;
  readonly parentRead: LiveRead<Option.Option<DrawnWorkflow>>;
  readonly trail: Arr.NonEmptyReadonlyArray<string>;
  readonly parentSteps: ReadonlyArray<string>;
  readonly remaining: Arr.NonEmptyReadonlyArray<string>;
  readonly dark: boolean;
  readonly wide: boolean;
  readonly drafts: CommentDrafts;
}) {
  const [step, ...rest] = remaining;
  const maybeFullscreen = useFullscreenDiagram();
  const isFullscreen = Option.isSome(maybeFullscreen);
  const maybeChild = pipe(
    getGraph(parentRead),
    Option.flatMap(({ steps }) => Arr.findFirst(steps, ({ id }) => id === step)),
    Option.flatMap(getChild),
  );
  const registered = useRegisteredGraph(organization, live ? maybeChild : Option.none());
  const proposed = useProposal(organization, live ? Option.none() : Option.map(maybeChild, (workflow) => ({ workflow, ref: focus.version })));
  const read = live ? registered : proposed;
  const maybeGraph = getGraph(read);
  const label = workflowWords(step) || "Sub-workflow";
  const path = [...parentSteps, step];
  const nextTrail: Arr.NonEmptyReadonlyArray<string> = [...trail, label];
  const innerGraphs = useProposedSubWorkflows(organization, rest.length === 0 && !live ? maybeGraph : Option.none(), Option.some(focus.version));
  const here = atSubSteps(focus, path);
  const address = workflowAddress(organization.name, here);
  const [maybeCopy, setCopy] = useState(Option.none<{ readonly address: string; readonly ok: boolean }>());
  const header = useElementRef<TamaguiElement>();
  const pending = parentRead._tag === "Loading" || (Option.isSome(maybeChild) && read._tag === "Loading");
  useEffect(() => {
    // The parent may have been scrolled down to its diagram. Bring the new address's controls into view on web.
    const maybeNode = header.getElement();
    if (!pending && Option.isSome(maybeNode) && "scrollIntoView" in maybeNode.value && typeof maybeNode.value.scrollIntoView === "function") {
      maybeNode.value.scrollIntoView({ block: "nearest" });
    }
  }, [address, pending, header]);
  const maybeReady = Option.all({ child: maybeChild, graph: maybeGraph });
  useEndFullscreen({ unavailable: !pending && Option.isNone(maybeReady) });
  if (Option.isSome(maybeGraph) && Arr.isReadonlyArrayNonEmpty(rest)) {
    return (
      <SubWorkflowAtStep
        key={step}
        organization={organization}
        focus={focus}
        onFocus={onFocus}
        live={live}
        parentRead={read}
        trail={nextTrail}
        parentSteps={path}
        remaining={rest}
        dark={dark}
        wide={wide}
        drafts={drafts}
      />
    );
  }
  const maybeLoadError: Option.Option<Error> =
    parentRead._tag === "Failed"
      ? Option.some(parentRead.error)
      : Option.isSome(maybeChild) && read._tag === "Failed"
        ? Option.some(read.error)
        : Option.none();
  const maybeCopied = pipe(
    maybeCopy,
    Option.filter((copy) => copy.address === address),
    Option.map(({ ok }) => ok),
  );
  const closeComments = () => {
    drafts.clear();
    onFocus(here);
  };
  const goBack = () => onFocus(atSubSteps(focus, parentSteps));
  const backButton = <SmallButton emphasis="secondary" onPress={goBack}>{`‹ Back to ${Arr.lastNonEmpty(trail)}`}</SmallButton>;
  const drawReady = ({ child, graph }: { readonly child: string; readonly graph: WorkflowGraph }) => {
    const maybeComments = Option.map(focus.maybeElement, (element) => (
      <CommentSheet
        organization={organization}
        workflow={child}
        version={commentVersionOf(focus.version)}
        element={element}
        label={elementWords(element, Option.some(graph))}
        maybeFocusComment={focus.maybeComment}
        placement={isFullscreen ? "over" : wide ? "side" : "sheet"}
        drafts={drafts}
        onClose={closeComments}
      />
    ));
    return (
      <>
        <WorkflowDescription maybeGraph={Option.some(graph)} />
        {live && <WorkflowRunFigures organization={organization} workflow={child} graph={graph} />}
        <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
          <YStack flex={1} minW={wide ? 0 : "100%"}>
            <SideDiagram
              organization={organization}
              workflow={child}
              live={live}
              side={live ? "current" : "proposed"}
              version={focus.version}
              dark={dark}
              address={address}
              graph={graph}
              maybeCompare={Option.none()}
              maybePanGroup={Option.none()}
              startFullscreen={isFullscreen}
              maybePanel={pipe(
                maybeComments,
                Option.filter(() => isFullscreen),
                Option.map((content) => ({ content, close: closeComments })),
              )}
              path={
                <XStack
                  role="navigation"
                  aria-label="Workflows shown"
                  style={{ ...OVER_DIAGRAM, left: 0, right: 0, bottom: 0 }}
                  bg="background"
                  borderTopWidth={1}
                  borderColor="border-color"
                  px="4"
                  py="2"
                  gap="3"
                  items="center"
                >
                  {backButton}
                  <Dim flex={1}>{nextTrail.join(" › ")}</Dim>
                </XStack>
              }
              innerGraphs={innerGraphs}
              onOpenSubWorkflow={(next) => onFocus(atSubSteps(focus, [...path, next]))}
              onElement={(element) => onFocus(atElement(here, element.key))}
            />
          </YStack>
          {wide &&
            !isFullscreen &&
            drawSome(maybeComments, (comments) => (
              <YStack w={400} shrink={0} borderLeftWidth={1} borderColor="line-color">
                {comments}
              </YStack>
            ))}
        </XStack>
        {!wide && !isFullscreen && drawSome(maybeComments, (comments) => comments)}
      </>
    );
  };
  return (
    <YStack role="group" aria-label={`Sub-workflow ${label}`}>
      <YStack ref={header.attach} px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <Dim>{nextTrail.join(" › ")}</Dim>
        <RowName>{label}</RowName>
        <Dim>{live ? "Current" : focus.version === MAIN_BRANCH ? "Today (main)" : `Proposed · ${focus.version}`}</Dim>
        <XStack flexWrap="wrap" gap="2">
          {backButton}
          {Option.isSome(maybeReady) && (
            <SmallButton
              emphasis="secondary"
              onPress={() => {
                clipboard.write(address).then(
                  () => setCopy(Option.some({ address, ok: true })),
                  () => setCopy(Option.some({ address, ok: false })),
                );
              }}
            >
              {Option.contains(maybeCopied, true) ? "Copied" : "Copy link"}
            </SmallButton>
          )}
        </XStack>
        {Option.contains(maybeCopied, false) && (
          <ErrorText mt="0" text="left">
            {userError("Couldn’t copy the sub-workflow link.", "Your device blocked clipboard access.", "Try again or copy the address from your browser.")}
          </ErrorText>
        )}
      </YStack>
      {pending ? (
        isFullscreen ? (
          <FullscreenPending address={address} />
        ) : (
          <Row>
            <Dim>Loading sub-workflow…</Dim>
          </Row>
        )
      ) : (
        Option.match(maybeReady, {
          onNone: () => (
            <Row>
              <Value>Sub-workflow unavailable</Value>
              {Option.match(maybeLoadError, {
                onNone: () => <Dim>This step is unavailable in the linked version.</Dim>,
                onSome: (error) => (
                  <ErrorText mt="0" text="left">
                    {formatFailure(error, "Couldn’t load this sub-workflow.")}
                  </ErrorText>
                ),
              })}
            </Row>
          ),
          onSome: drawReady,
        })
      )}
    </YStack>
  );
}

/** The graphs of the workflows a proposal's sub-workflow steps run, under the same ref, so the diagram opens them too. */
function useProposedSubWorkflows(organization: Organization, maybeGraph: Option.Option<WorkflowGraph>, maybeRef: Option.Option<string>): WorkflowGraphs {
  const maybeProposal = Option.all({ graph: maybeGraph, ref: maybeRef });
  const ref = Option.getOrElse(maybeRef, () => "");
  const names = useSameList(
    Option.match(maybeProposal, { onNone: () => [], onSome: ({ graph }) => [...new Set(graph.steps.flatMap((step) => Option.toArray(getChild(step))))] }),
  );
  const reads = useProposals(
    organization,
    names.map((workflow) => ({ workflow, ref })),
  );
  // Drawn together, once each has answered. One that failed or has no such proposal is left out.
  return useMemo(
    () =>
      reads.some(({ _tag }) => _tag === "Loading")
        ? {}
        : Object.fromEntries(Arr.zip(names, reads).flatMap(([name, read]) => Option.toArray(Option.map(getGraph(read), (graph) => [name, graph] as const)))),
    [reads, names],
  );
}

type Bound = Extract<ResourceRequirement, { readonly status: "bound" }>;

/** What a bound resource is, by the names its connector gives it, and by its ids while the connector can't be read. */
function boundLabel({ provider, type, binding }: Bound, maybeGroups: Option.Option<ConnectorGroups>): string {
  const maybeFound = pipe(
    maybeGroups,
    Option.flatMap(({ categories }) => Arr.findFirst(categories, ({ kind }) => kind === provider)),
    Option.flatMap(({ connectors }) =>
      Arr.findFirst(connectors, (connector) =>
        Option.map(
          Arr.findFirst(connector.connections, ({ connectionId }) => connectionId === binding.connection),
          (account) => ({ connector, account }),
        ),
      ),
    ),
  );
  return Option.match(maybeFound, {
    onNone: () => `${provider} · ${binding.instance}`,
    onSome: ({ connector, account }) => {
      const maybeAccountName = Option.filter(account.maybeAccountName, (name) => name !== "" && connector.connections.length > 1);
      const maybeResource = Arr.findFirst(
        Option.getOrElse(account.maybeResources, () => []),
        (resource) => resource.type === type && resource.id === binding.instance,
      );
      return [
        connector.name,
        ...Option.toArray(maybeAccountName),
        Option.match(maybeResource, { onNone: () => binding.instance, onSome: ({ name }) => name }),
      ].join(" · ");
    },
  });
}

function BoundResource({ requirement, maybeGroups }: { readonly requirement: Bound; readonly maybeGroups: Option.Option<ConnectorGroups> }) {
  const label = boundLabel(requirement, maybeGroups);
  if (Option.isNone(requirement.maybeUse)) return <Value>{`${label} · ${UNKNOWN}`}</Value>;
  const use = requirement.maybeUse.value;
  if (use.status === "unused") return <Value>{`○ ${label} · Not used yet`}</Value>;
  const at = new Date(use.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  return (
    <YStack gap="1">
      <Value>{`${use.status === "worked" ? "✓" : "✗"} ${label} · ${use.status === "worked" ? "Worked" : "Failed"} · ${at}`}</Value>
      {use.status === "failed" && <Dim>{`${use.by === "step" ? "Step" : "Machine"} ${use.name} · ${use.reason}`}</Dim>}
    </YStack>
  );
}

/** The connections a workflow's resources are bound to. */
function WorkflowFigures({
  name,
  maybeRequirements,
  maybeGroups,
}: {
  readonly name: string;
  readonly maybeRequirements: Option.Option<ReadonlyArray<ResourceRequirement>>;
  readonly maybeGroups: Option.Option<ConnectorGroups>;
}) {
  return (
    <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
      <Dim>{name + " uses"}</Dim>
      {Option.match(maybeRequirements, {
        onNone: () => <Value>{UNKNOWN}</Value>,
        onSome: (requirements) =>
          requirements.length === 0 ? (
            <Value>No connectors</Value>
          ) : (
            <>
              {requirements.map((requirement) =>
                requirement.status === "bound" ? (
                  <BoundResource key={requirement.name} requirement={requirement} maybeGroups={maybeGroups} />
                ) : (
                  <YStack key={requirement.name} gap="1">
                    <Value>{`⚠ ${requirement.provider} ${requirement.type} · Not bound`}</Value>
                    <Dim>{requirement.reason}</Dim>
                  </YStack>
                ),
              )}
            </>
          ),
      })}
    </YStack>
  );
}

function WorkflowOverview({ workflows, onOpen }: { readonly workflows: ReadonlyArray<InstalledWorkflow>; readonly onOpen: (workflow: string) => void }) {
  return (
    <YStack role="list" aria-label="Workflows">
      {workflows.map(({ name, maybeFigures }) => {
        const tasks = Option.match(maybeFigures, { onNone: () => "Not registered yet", onSome: (figures) => taskTotalText(taskTotalsOf(figures).total) });
        return (
          <DenseRow key={name} role="listitem" aria-label={name} py="0">
            <XStack
              role="button"
              tabIndex={0}
              aria-label={`Open ${name}, ${tasks}`}
              onPress={() => onOpen(name)}
              cursor="pointer"
              items="center"
              justify="space-between"
              gap="2"
              minH={44}
              py="2"
            >
              <RowName shrink={1}>{name}</RowName>
              <Dim shrink={0}>{tasks} ›</Dim>
            </XStack>
          </DenseRow>
        );
      })}
    </YStack>
  );
}

function WorkflowSummary({
  organization,
  workflow: { name, usesAgents, usesCode, maybeFigures },
  running,
  canManage,
}: {
  readonly organization: Organization;
  readonly workflow: InstalledWorkflow;
  /** The graph it runs now. */
  readonly running: LiveRead<Option.Option<DrawnWorkflow>>;
  readonly canManage: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const maybeSteps = Option.flatMap(maybeFigures, () =>
    Option.map(dataOf(running), Option.match({ onNone: () => [], onSome: ({ graph }) => graph.steps.map(({ id }) => id) })),
  );
  const runs = useRecentRuns(organization, { workflow: name, maybeSteps });
  return (
    <Row role="group" aria-label="Workflow summary">
      <RowName>{name}</RowName>
      <Dim>Package</Dim>
      {Option.match(
        Option.flatMap(maybeFigures, ({ maybePackage }) => maybePackage),
        { onNone: () => <Value>{UNKNOWN}</Value>, onSome: (source) => <WorkflowPackage source={source} /> },
      )}
      {Option.match(maybeFigures, {
        onNone: () => <Value>Not registered yet</Value>,
        onSome: (figures) => (
          <>
            <TaskTotal totals={taskTotalsOf(figures)} />
            {(Option.isSome(figures.maybeRunLimit) || usesAgents || usesCode) && (
              <WorkflowLimits
                organization={organization}
                workflow={name}
                budgets={figures.budgets}
                maybeRunLimit={figures.maybeRunLimit}
                usesAgents={usesAgents}
                usesCode={usesCode}
                canManage={canManage}
              />
            )}
            <Dim>Ended</Dim>
            <Value>{endedText(figures.ends)}</Value>
            <Dim>Recent runs</Dim>
            {runs._tag === "Failed" ? (
              <ErrorText mt="0" text="left">
                {formatFailure(runs.error, "Couldn’t load recent runs.")}
              </ErrorText>
            ) : running._tag === "Failed" ? (
              <ErrorText mt="0" text="left">
                {formatFailure(running.error, "Couldn’t load the workflow graph.")}
              </ErrorText>
            ) : runs._tag === "Loading" ? (
              <Spinner color="color" self="flex-start" />
            ) : runs.data.length === 0 ? (
              <Value>None</Value>
            ) : (
              runs.data.map((run) => <Value key={run.step + run.task + run.call}>{runText({ run, now })}</Value>)
            )}
          </>
        ),
      })}
    </Row>
  );
}

/** Whether an address is a repository's own page on GitHub. */
const isRepositoryPage = (url: string): boolean => /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(url) && !/\/\.{1,2}$/.test(url);

function WorkflowPackage({ source: { name, version, maybeRepository } }: { readonly source: PackageSource }) {
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  return (
    <>
      <XStack gap="1" flexWrap="wrap">
        {Option.match(Option.filter(maybeRepository, isRepositoryPage), {
          onNone: () => <Value>{name}</Value>,
          onSome: (repository) => (
            <Value
              role="link"
              tabIndex={0}
              cursor="pointer"
              textDecorationLine="underline"
              onPress={() => {
                Linking.openURL(repository).then(
                  () => setProblem(Option.none()),
                  () =>
                    setProblem(
                      Option.some(
                        userError(
                          "Couldn’t open the package repository.",
                          "Your device couldn’t open the link in a browser.",
                          "Try again or open the repository directly on GitHub.",
                        ),
                      ),
                    ),
                );
              }}
            >
              {name}
            </Value>
          ),
        })}
        <Value>{`· ${version}`}</Value>
      </XStack>
      <RowProblem maybeProblem={maybeProblem} />
    </>
  );
}

/** Saves one change at a time: pressing again before the server answers does nothing. */
function useSaving(whatFailed: string) {
  const [saving, setSaving] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const save = async (change: () => Promise<void>) => {
    if (saving) return;
    setSaving(true);
    setProblem(Option.none());
    try {
      await change();
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, whatFailed)));
    } finally {
      setSaving(false);
    }
  };
  return { saving, maybeProblem, save };
}

/**
 * A workflow's two limits, each its runs now of how many may run at once, shown only for the kind of step it has; an
 * owner lowers or raises each by one.
 */
function WorkflowLimits({
  organization,
  workflow,
  budgets,
  maybeRunLimit,
  usesAgents,
  usesCode,
  canManage,
}: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly budgets: WorkflowBudgets;
  readonly maybeRunLimit: Option.Option<WorkflowRunLimit>;
  readonly usesAgents: boolean;
  readonly usesCode: boolean;
  readonly canManage: boolean;
}) {
  const { saving, maybeProblem, save } = useSaving("Couldn’t change the limit.");
  const change = (budget: "agents" | "cpu", by: 1 | -1) =>
    save(() => {
      const limits = { agents: budgets.agents.limit, cpu: budgets.cpu.limit };
      return setWorkflowBudgets(organization, { workflow, budgets: { ...limits, [budget]: limits[budget] + by } });
    });
  const line = (budget: "agents" | "cpu") => {
    const words = limitText({ label: budget === "agents" ? "Agents" : "CPU", ...budgets[budget] }) + (saving ? " · Saving" : "");
    if (!canManage) return <Value key={budget}>{words}</Value>;
    const name = budget === "agents" ? "agent" : "CPU";
    return (
      <XStack key={budget} items="center" justify="space-between" gap="2" minH={44}>
        <Value>{words}</Value>
        <XStack gap="2">
          <SmallButton
            emphasis="secondary"
            aria-label={`Lower ${workflow}'s ${name} limit`}
            disabled={saving || budgets[budget].limit === 0}
            onPress={() => {
              change(budget, -1).catch(ignore);
            }}
          >
            −
          </SmallButton>
          <SmallButton
            emphasis="secondary"
            aria-label={`Raise ${workflow}'s ${name} limit`}
            disabled={saving}
            onPress={() => {
              change(budget, 1).catch(ignore);
            }}
          >
            +
          </SmallButton>
        </XStack>
      </XStack>
    );
  };
  return (
    <>
      <Dim>Limits</Dim>
      {drawSome(maybeRunLimit, (runLimit) => (
        <WorkflowRunLimitControls organization={organization} workflow={workflow} state={runLimit} canManage={canManage} />
      ))}
      {usesAgents && line("agents")}
      {usesCode && line("cpu")}
      {drawSome(maybeProblem, (problem) => (
        <Value>{"⚠ " + problem}</Value>
      ))}
    </>
  );
}

function WorkflowRunLimitControls({
  organization,
  workflow,
  state: { maybeLimit, inProgress, maybePer, overridden },
  canManage,
}: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly state: WorkflowRunLimit;
  readonly canManage: boolean;
}) {
  const { saving, maybeProblem, save } = useSaving("Couldn’t change the run limit.");
  const setLimit = (maybeNext: Option.Option<number>) => {
    save(() => setWorkflowRunLimit(organization, { workflow, maybeLimit: maybeNext })).catch(ignore);
  };
  const progress = inProgress.toLocaleString("en-US");
  const maximum = Option.match(maybeLimit, { onNone: () => " · No overall limit", onSome: (limit) => " of " + limit.toLocaleString("en-US") });
  return (
    <YStack gap="1" role="group" aria-label="Run limit">
      <XStack items="center" justify="space-between" gap="2" minH={44}>
        <YStack flex={1} minW={0}>
          <Value>{`Runs: ${progress} in progress${maximum}${saving ? " · Saving" : ""}`}</Value>
        </YStack>
        {canManage &&
          Option.match(maybeLimit, {
            onNone: () => (
              <SmallButton emphasis="secondary" disabled={saving} onPress={() => setLimit(Option.some(Math.max(1, inProgress)))}>
                Set run limit
              </SmallButton>
            ),
            onSome: (limit) => (
              <XStack gap="2">
                <SmallButton
                  emphasis="secondary"
                  aria-label={`Lower ${workflow}'s run limit`}
                  disabled={saving || limit <= 1}
                  onPress={() => setLimit(Option.some(limit - 1))}
                >
                  −
                </SmallButton>
                <SmallButton
                  emphasis="secondary"
                  aria-label={`Raise ${workflow}'s run limit`}
                  disabled={saving || limit >= Number.MAX_SAFE_INTEGER}
                  onPress={() => setLimit(Option.some(limit + 1))}
                >
                  +
                </SmallButton>
              </XStack>
            ),
          })}
      </XStack>
      {(Option.isSome(maybeLimit) || Option.isSome(maybePer)) && <Dim>At the limit, new tasks wait while admitted tasks continue.</Dim>}
      {drawSome(maybePer, ({ limit, field }) => (
        <Dim>{`Definition limit: ${limit.toLocaleString("en-US")} per ${field}`}</Dim>
      ))}
      {canManage && overridden && (
        <XStack>
          <SmallButton emphasis="secondary" disabled={saving} onPress={() => setLimit(Option.none())}>
            Use definition
          </SmallButton>
        </XStack>
      )}
      {drawSome(maybeProblem, (problem) => (
        <Value>{"⚠ " + problem}</Value>
      ))}
    </YStack>
  );
}

/** How each part of the total is drawn: ended solid, running striped, waiting empty, so fill tells them apart, not colour. */
type PartFill = "solid" | "striped" | "empty";

/** A fill drawn inside its box: a solid block, thin upright stripes, or nothing. The box clips the stripes. */
function Fill({ fill }: { readonly fill: PartFill }) {
  if (fill === "solid") return <YStack flex={1} bg="color" />;
  if (fill === "empty") return <></>;
  return (
    <XStack flex={1} overflow="hidden" gap={3}>
      {Array.from({ length: 120 }, (_, index) => (
        <YStack key={index} w={2} shrink={0} bg="color" />
      ))}
    </XStack>
  );
}

/** A legend's sample of one part's fill. */
function Swatch({ fill }: { readonly fill: PartFill }) {
  return (
    <XStack w={14} h={12} borderWidth={1.5} borderColor="color" overflow="hidden">
      <Fill fill={fill} />
    </XStack>
  );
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
  return (
    <>
      <RowName fontSize={15}>{taskTotalText(totals.total)}</RowName>
      {totals.total > 0 && (
        <XStack role="img" aria-label={taskPartsText(totals)} h={16} borderWidth={1.5} borderColor="color" rounded={4} overflow="hidden">
          {parts
            .filter(({ tasks }) => tasks > 0)
            .map(({ fill, tasks }, index) => (
              <XStack key={fill} flex={tasks} borderLeftWidth={index === 0 ? 0 : 1.5} borderColor="color">
                <Fill fill={fill} />
              </XStack>
            ))}
        </XStack>
      )}
      <XStack items="center" gap="1" flexWrap="wrap">
        <Swatch fill="solid" />
        <Value>{totals.ended.toLocaleString("en-US")} ended ·</Value>
        <Swatch fill="striped" />
        <Value>{totals.running.toLocaleString("en-US")} running ·</Value>
        <Swatch fill="empty" />
        <Value>{totals.waiting.toLocaleString("en-US")} waiting</Value>
      </XStack>
    </>
  );
}

/**
 * Says each change of a mounted live region's text to iOS's screen reader, which has no live regions, as a live region
 * does on the website and Android: initial mount (even with empty text after a failed read) is not spoken, and every
 * later change to a new non-empty text — including empty to non-empty on retry — is spoken.
 */
function useAnnouncedOnIos({ scope, mounted, maybeText }: { readonly scope: string; readonly mounted: boolean; readonly maybeText: Option.Option<string> }) {
  const text = Option.getOrElse(maybeText, () => "");
  const last = useRef<{ readonly scope: string; readonly maybeShown: Option.Option<string> }>({ scope, maybeShown: Option.none() });
  useEffect(() => {
    const maybePrevious = last.current.scope === scope ? last.current.maybeShown : Option.none();
    const { maybeNext, maybeAnnouncement } = nextIosAnnouncement({
      maybePrevious,
      mounted,
      maybeText: text === "" ? Option.none() : Option.some(text),
    });
    last.current = { scope, maybeShown: maybeNext };
    if (Platform.OS === "ios" && Option.isSome(maybeAnnouncement)) AccessibilityInfo.announceForAccessibility(maybeAnnouncement.value);
  }, [scope, mounted, text]);
}

/** Both run summaries use one read of the installed graph's steps. */
function WorkflowRunFigures({
  organization,
  workflow,
  graph,
}: {
  readonly organization: Organization;
  readonly workflow: string;
  readonly graph: WorkflowGraph;
}) {
  const steps = graph.steps.map(({ id }) => id);
  const scope = `${organization.name}\0${workflow}`;
  const [maybeRetriedScope, setRetriedScope] = useState(Option.none<string>());
  const hasRetried = Option.contains(maybeRetriedScope, scope);
  const { read: stats, isReading, readAgain } = useStepRunStats(organization, { workflow, maybeSteps: Option.some(steps) });
  const refreshFigures = () => {
    setRetriedScope(Option.some(scope));
    readAgain();
  };
  // A live region on the website and Android. iOS has none, so it is told each change itself.
  const maybeStatus = runFiguresStatusText(
    stats._tag === "Loading"
      ? { state: "loading" }
      : stats._tag === "Failed"
        ? { state: "failed", isReading, hasRetried }
        : { state: "ready", coverage: { partlyCounted: partlyCountedSteps(stats.data.steps), readAt: stats.data.readAt, now: Date.now() }, isReading },
  );
  useAnnouncedOnIos({ scope, mounted: stats._tag !== "Loading", maybeText: maybeStatus });
  /** Both sections show one read, which is read again only when this is pressed. */
  const refresh = (
    <SmallButton emphasis="secondary" disabled={isReading} onPress={refreshFigures}>
      {isReading ? "Refreshing…" : "Refresh run figures"}
    </SmallButton>
  );
  const drawStopsBody = () => {
    if (stats._tag === "Failed")
      return (
        <ErrorText mt="0" text="left">
          {formatFailure(stats.error, "Couldn’t load where runs stopped.")}
        </ErrorText>
      );
    if (stats._tag === "Loading") return <Spinner color="color" self="flex-start" />;
    const stops = whereRunsStopped({ steps, lines: graph.lines, stats: stats.data.steps });
    return (
      <>
        <Value>{mostStoppedText({ maybeMost: getMostStopped(stops), anyRuns: stops.some(({ runs }) => runs > 0) })}</Value>
        {stops.map((step) => (
          <YStack key={step.step} role="listitem" aria-label={step.step} borderTopWidth={1} borderColor="line-color" pt="2" gap="1">
            <RowName fontSize={15}>{step.step}</RowName>
            <Value>{stepStopsText(step)}</Value>
            {drawSome(getStopReasonsText(step), (reasons) => (
              <Value>{reasons}</Value>
            ))}
            {drawSome(step.maybeMedianSeconds, (seconds) => (
              <Dim>{medianText(seconds)}</Dim>
            ))}
          </YStack>
        ))}
      </>
    );
  };
  const drawOutputs = () => {
    if (stats._tag === "Failed")
      return (
        <ErrorText mt="0" text="left">
          {formatFailure(stats.error, "Couldn’t load what runs produced.")}
        </ErrorText>
      );
    if (stats._tag === "Loading") return <Dim>Loading run figures…</Dim>;
    const outputs = runOutputs(stats.data.steps);
    return (
      <>
        <Value>{runOutputsText(outputs)}</Value>
        {outputs.steps.length > 0 && (
          <>
            <YStack role="list" gap="2">
              {outputs.steps.map(({ step, endStates, filesWritten }) => (
                <YStack key={step} role="listitem" aria-label={step} borderTopWidth={1} borderColor="line-color" pt="2" gap="1">
                  <RowName fontSize={15}>{step}</RowName>
                  {endStates.map((endState) => (
                    <Value key={endState.endState}>{runOutputText(endState)}</Value>
                  ))}
                  {filesWritten > 0 && <Value>{fileWritesText(filesWritten)}</Value>}
                </YStack>
              ))}
            </YStack>
            <Dim>{keptRunsText({ partlyCounted: partlyCountedSteps(stats.data.steps), readAt: stats.data.readAt, now: Date.now() })}</Dim>
          </>
        )}
      </>
    );
  };
  return (
    <>
      <YStack role="group" aria-label="Where runs stopped" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <RowName fontSize={15}>Where runs stopped</RowName>
        {drawStopsBody()}
        {stats._tag !== "Loading" && <Dim aria-live="polite">{Option.getOrElse(maybeStatus, () => "")}</Dim>}
        {stats._tag !== "Loading" && refresh}
      </YStack>
      <YStack role="group" aria-label="What runs produced" px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <RowName fontSize={15}>What runs produced</RowName>
        {drawOutputs()}
      </YStack>
      {graph.steps.some(({ kind }) => kind === "agent") && <WorkflowAgentQueues organization={organization} workflow={workflow} graph={graph} />}
    </>
  );
}
