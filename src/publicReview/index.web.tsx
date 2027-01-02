import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { Option, pipe } from "effect";
import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { PUBLIC_REVIEWS, type PublicReview } from "../reviews";
import { useAppearance } from "../theme";
import { currentWorkflow, pathOfPlace } from "../place/parse";
import { SmallButton, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome } from "../theme/drawSome";
import { elementWords } from "../pages/elementWords";
import { Dim, PageColumn, Row, RowName, Segmented } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { WorkflowDiagram, type TappedElement } from "../workflowDiagram";
import { OVER_DIAGRAM, useFullscreenDiagram } from "../workflowDiagram/fullscreen";

const REVIEW_PATH = "/review/";

/** A review with the workflow it is about in both versions. */
interface ReviewedVersions {
  readonly review: PublicReview;
  readonly current: WorkflowGraph;
  readonly proposed: WorkflowGraph;
}
const getVersions = (review: PublicReview): Option.Option<ReviewedVersions> =>
  Option.map(
    Option.all({
      current: Option.fromUndefinedOr(review.today[review.workflow]),
      proposed: Option.fromUndefinedOr(review.proposed[review.workflow]),
    }),
    (versions) => ({ review, ...versions }),
  );

/** The public review a website address names (`/review/skill-refinement`), drawn with no sign-in; none for any other address. */
export function usePublicReview(): Option.Option<Content> {
  const { pathname } = window.location;
  if (!pathname.startsWith(REVIEW_PATH)) return Option.none();
  const name = pathname.slice(REVIEW_PATH.length).replace(/\/$/, "");
  return Option.some(
    pipe(
      Option.fromUndefinedOr(PUBLIC_REVIEWS[name]),
      Option.flatMap(getVersions),
      Option.match({
        onNone: () => (
          <Row>
            <Dim>No such review</Dim>
          </Row>
        ),
        onSome: (versions) => <PublicReviewPage {...versions} />,
      }),
    ),
  );
}

/** Wide enough for the two versions side by side. */
const WIDE = 1000;

type Side = "today" | "proposed";
type Showing = Side | "both";
type ReviewSelection = TappedElement & { readonly side: Side };

/**
 * One workflow's design for review: today's version and the proposed one, drawn by the workflow platform's renderer from
 * their graphs, with what the proposal adds, removes and changes marked by tag and outline.
 */
function PublicReviewPage({ review, current, proposed }: ReviewedVersions) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const { scheme } = useAppearance();
  const [chosen, setChosen] = useState<Showing>("proposed");
  const [panGroup] = useState<DiagramPanGroup>(() => new Set());
  const [maybeTapped, setTapped] = useState(Option.none<ReviewSelection>());
  const isFullscreen = Option.isSome(useFullscreenDiagram());
  const showing: Showing = chosen === "both" && !wide ? "proposed" : chosen;
  const sides: ReadonlyArray<Side> = showing === "both" ? ["today", "proposed"] : [showing];
  const close = () => setTapped(Option.none());
  const maybeBar = Option.map(maybeTapped, (tapped) => <CommentBar review={review} tapped={tapped} onClose={close} />);
  return (
    <PageColumn wide>
      <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <RowName>{review.title}</RowName>
        <Segmented
          name="Version"
          chosen={showing}
          onChoose={setChosen}
          options={[
            { option: "today", label: "Today" },
            { option: "proposed", label: "Proposed" },
            ...(wide ? [{ option: "both" as const, label: "Side by side" }] : []),
          ]}
        />
        <Dim>
          Marked: NEW (dashed outline), REMOVED (dotted, struck through), CHANGED (solid outline). Drag to pan. Scroll or pinch to zoom. Hover over a line or
          focus an outcome to trace its path. Click or tap a line to keep it highlighted. Tap empty space to clear it.
        </Dim>
      </YStack>
      <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
        {sides.map((side) => (
          <YStack key={side} flex={1} minW={wide ? 0 : "100%"} borderRightWidth={sides.length > 1 && side === "today" ? 1 : 0} borderColor="line-color">
            {sides.length > 1 && (
              <Row>
                <Value>{side === "today" ? "Today" : "Proposed"}</Value>
              </Row>
            )}
            <WorkflowDiagram
              workflow={review.workflow}
              source={{ kind: "static", graphs: side === "today" ? review.today : review.proposed }}
              maybeOrganization={Option.none()}
              maybeOnOpenSubWorkflow={Option.none()}
              startFullscreen={false}
              path={<></>}
              maybeCompare={Option.some({
                current,
                proposed,
                side: side === "today" ? "current" : "proposed",
                otherGraphs: side === "today" ? review.proposed : review.today,
              })}
              maybePanGroup={showing === "both" ? Option.some(panGroup) : Option.none()}
              maybePanel={pipe(
                maybeBar,
                Option.filter(() => isFullscreen),
                Option.map((content) => ({ content, close })),
              )}
              commentCounts={NO_COMMENTS}
              dark={scheme === "dark"}
              address={window.location.href}
              onElement={(element) => {
                if (element.workflow === review.workflow || element.subSteps.length > 0) setTapped(Option.some({ ...element, side }));
              }}
            />
          </YStack>
        ))}
      </XStack>
      {!isFullscreen && drawSome(maybeBar, (bar) => bar)}
    </PageColumn>
  );
}

const NO_COMMENTS: ReadonlyMap<string, number> = new Map();

/**
 * The element tapped, at the foot of the screen, with Comment: its comment thread on the organization's Workflows tab,
 * where a member of the organization reads and writes comments and each one goes to the comment-answering workflow.
 */
function CommentBar({ review, tapped, onClose }: { readonly review: PublicReview; readonly tapped: ReviewSelection; readonly onClose: () => void }) {
  const { workflow, key, label, side, subSteps } = tapped;
  const maybeGraph = Option.fromUndefinedOr((side === "today" ? review.today : review.proposed)[workflow]);
  const address = pathOfPlace({
    page: "organization",
    name: review.comments.organization,
    tab: "workflows",
    maybeConnector: Option.none(),
    maybeWorkflow: Option.some({
      ...currentWorkflow(review.workflow),
      version: side === "today" ? review.comments.today : review.comments.proposed,
      subSteps,
      maybeElement: Option.some(key),
    }),
  });
  return (
    <XStack
      role="region"
      aria-label="Tapped element"
      style={{ ...OVER_DIAGRAM, left: 0, right: 0, bottom: 0 }}
      bg="background"
      borderTopWidth={2}
      borderColor="border-color"
      px="4"
      py="3"
      gap="3"
      items="center"
    >
      <YStack flex={1}>
        <Value>{elementWords(key, maybeGraph)}</Value>
        <Dim>{side === "today" ? "Today" : "Proposed"}</Dim>
      </YStack>
      <SmallButton
        emphasis="primary"
        role="link"
        aria-label={`Comment on ${label}`}
        onPress={() => {
          window.location.href = address;
        }}
      >
        Comment
      </SmallButton>
      <SmallButton emphasis="secondary" aria-label="Close" onPress={onClose}>
        Close
      </SmallButton>
    </XStack>
  );
}
