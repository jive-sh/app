import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { Option } from "effect";
import { useState, type ReactElement } from "react";
import { useWindowDimensions } from "react-native";
import { PUBLIC_REVIEWS, type PublicReview } from "../reviews";
import { useAppearance } from "../theme";
import { currentWorkflow, pathOfPlace } from "../place/parse";
import { ActionButton, Value } from "../theme/components";
import { elementWords } from "../pages/CommentSheet";
import { Dim, PageColumn, Row, RowName, Segmented } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { WorkflowDiagram, type TappedElement } from "../workflowDiagram";
import { OVER_DIAGRAM, useFullscreenDiagram } from "../workflowDiagram/fullscreen";

const REVIEW_PATH = "/review/";

/** The public review a website address names (`/review/skill-refinement`), drawn with no sign-in; null for any other address. */
export function usePublicReview(): ReactElement | null {
  const name = window.location.pathname.startsWith(REVIEW_PATH) ? window.location.pathname.slice(REVIEW_PATH.length).replace(/\/$/, "") : undefined;
  const review = name === undefined ? undefined : PUBLIC_REVIEWS[name];
  return name === undefined ? null : review === undefined ? <Row><Dim>No such review</Dim></Row> : <PublicReviewPage review={review} />;
}

/** Wide enough for the two versions side by side. */
const WIDE = 1000;

type Showing = "today" | "proposed" | "both";
type ReviewSelection = TappedElement & { readonly side: "today" | "proposed" };

/**
 * One workflow's design for review: today's version and the proposed one, drawn by the workflow platform's renderer from
 * their graphs, with what the proposal adds, removes and changes marked by tag and outline.
 */
function PublicReviewPage({ review }: { readonly review: PublicReview }) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const { scheme } = useAppearance();
  const [chosen, setChosen] = useState<Showing>("proposed");
  const [panGroup] = useState<DiagramPanGroup>(() => new Set());
  const [tapped, setTapped] = useState<ReviewSelection>();
  const fullscreen = Option.getOrUndefined(useFullscreenDiagram());
  const showing: Showing = chosen === "both" && !wide ? "proposed" : chosen;
  const current = review.today[review.workflow]!;
  const proposed = review.proposed[review.workflow]!;
  const sides: ReadonlyArray<"today" | "proposed"> = showing === "both" ? ["today", "proposed"] : [showing];
  const close = () => setTapped(undefined);
  const bar = tapped === undefined ? null : <CommentBar review={review} tapped={tapped} onClose={close} />;
  return (
    <PageColumn wide>
      <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <RowName>{review.title}</RowName>
        <Segmented name="Version" chosen={showing} onChoose={setChosen}
          options={[{ option: "today", label: "Today" }, { option: "proposed", label: "Proposed" }, ...(wide ? [{ option: "both" as const, label: "Side by side" }] : [])]} />
        <Dim>Marked: NEW (dashed outline), REMOVED (dotted, struck through), CHANGED (solid outline). Drag to pan. Scroll or pinch to zoom. Hover over a line or focus an outcome to trace its path. Click or tap a line to keep it highlighted. Tap empty space to clear it.</Dim>
      </YStack>
      <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
        {sides.map((side) => (
          <YStack key={side} flex={1} minW={wide ? 0 : "100%"} borderRightWidth={sides.length > 1 && side === "today" ? 1 : 0} borderColor="line-color">
            {sides.length > 1 ? <Row><Value>{side === "today" ? "Today" : "Proposed"}</Value></Row> : null}
            <WorkflowDiagram workflow={review.workflow} source={{ kind: "static", graphs: side === "today" ? review.today : review.proposed }}
              compare={{ current, proposed, side: side === "today" ? "current" : "proposed", otherGraphs: side === "today" ? review.proposed : review.today }}
              {...(showing === "both" ? { panGroup } : {})}
              {...(fullscreen && bar !== null ? { panel: { content: bar, close } } : {})}
              commentCounts={NO_COMMENTS} dark={scheme === "dark"} address={window.location.href}
              onElement={(element) => { if (element.workflow === review.workflow || element.subSteps) setTapped({ ...element, side }); }} />
          </YStack>
        ))}
      </XStack>
      {fullscreen ? null : bar}
    </PageColumn>
  );
}

const NO_COMMENTS: ReadonlyMap<string, number> = new Map();

/**
 * The element tapped, at the foot of the screen, with Comment: its comment thread on the organization's Workflows tab,
 * where a member of the organization reads and writes comments and each one goes to the comment-answering workflow.
 */
function CommentBar({ review, tapped, onClose }: {
  readonly review: PublicReview;
  readonly tapped: ReviewSelection;
  readonly onClose: () => void;
}) {
  const address = pathOfPlace({
    page: "organization", name: review.comments.organization, tab: "workflows",
    maybeWorkflow: Option.some({
      ...currentWorkflow(review.workflow), version: tapped.side === "today" ? review.comments.today : review.comments.proposed,
      subSteps: tapped.subSteps ?? [], maybeElement: Option.some(tapped.key),
    }),
  });
  return (
    <XStack role="region" aria-label="Tapped element" style={{ ...OVER_DIAGRAM, left: 0, right: 0, bottom: 0 }}
      bg="background" borderTopWidth={2} borderColor="border-color" px="4" py="3" gap="3" items="center">
      <YStack flex={1}>
        <Value>{elementWords(tapped.key)}</Value>
        <Dim>{tapped.side === "today" ? "Today" : "Proposed"}</Dim>
      </YStack>
      <ActionButton emphasis="primary" size="small" role="link" label={`Comment on ${tapped.label}`} onPress={() => { window.location.href = address; }}>Comment</ActionButton>
      <ActionButton emphasis="secondary" size="small" label="Close" onPress={onClose}>Close</ActionButton>
    </XStack>
  );
}
