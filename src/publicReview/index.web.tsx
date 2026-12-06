import { useState, type ReactElement } from "react";
import { useWindowDimensions } from "react-native";
import { PUBLIC_REVIEWS, type PublicReview } from "../reviews";
import { useAppearance } from "../theme";
import { Value } from "../theme/components";
import { Dim, PageColumn, Row, RowName, Segmented } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";
import { WorkflowDiagram } from "../workflowDiagram";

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

/**
 * One workflow's design for review: today's version and the proposed one, drawn by the workflow platform's renderer from
 * their graphs, with what the proposal adds, removes and changes marked by tag and outline. It fits the screen; two
 * fingers pinch, one moves it once zoomed, and Fit goes back.
 */
function PublicReviewPage({ review }: { readonly review: PublicReview }) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const { scheme } = useAppearance();
  const [chosen, setChosen] = useState<Showing>("proposed");
  const showing: Showing = chosen === "both" && !wide ? "proposed" : chosen;
  const current = review.today[review.workflow]!;
  const proposed = review.proposed[review.workflow]!;
  const sides: ReadonlyArray<"today" | "proposed"> = showing === "both" ? ["today", "proposed"] : [showing];
  return (
    <PageColumn wide>
      <YStack px="4" py="3" gap="2" borderBottomWidth={1} borderColor="line-color">
        <RowName>{review.title}</RowName>
        <Segmented name="Version" chosen={showing} onChoose={setChosen}
          options={[{ option: "today", label: "Today" }, { option: "proposed", label: "Proposed" }, ...(wide ? [{ option: "both" as const, label: "Side by side" }] : [])]} />
        <Dim>Marked: NEW (dashed outline), REMOVED (dotted, struck through), CHANGED (thick outline). Pinch to zoom; Fit shows it all.</Dim>
      </YStack>
      <XStack flexWrap={wide ? "nowrap" : "wrap"} items="flex-start">
        {sides.map((side) => (
          <YStack key={side} flex={1} minW={wide ? 0 : "100%"} borderRightWidth={sides.length > 1 && side === "today" ? 1 : 0} borderColor="line-color">
            {sides.length > 1 ? <Row><Value>{side === "today" ? "Today" : "Proposed"}</Value></Row> : null}
            <WorkflowDiagram workflow={review.workflow} source={{ kind: "static", graphs: side === "today" ? review.today : review.proposed }}
              compare={{ current, proposed, side: side === "today" ? "current" : "proposed" }}
              commentCounts={NO_COMMENTS} onElement={() => undefined} dark={scheme === "dark"} address={window.location.href} />
          </YStack>
        ))}
      </XStack>
    </PageColumn>
  );
}

const NO_COMMENTS: ReadonlyMap<string, number> = new Map();
