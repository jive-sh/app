import { Option } from "effect";
import type { CommunityPlace, Place } from "../place";
import { defaultFeedbackCategory, feedbackTabs } from "../place/feedbackPlaces";
import { plainTab, TabStrip } from "../theme/TabStrip";
import { YStack } from "../theme/tamagui";
import { CommunityWorkflows } from "./CommunityWorkflows";
import { FeedbackPage } from "./FeedbackPage";
import { PageUnder } from "./Screen";
import type { Content } from "../theme/content";

export function CommunityHome({ place, go, sections }: { readonly place: CommunityPlace; readonly go: (place: Place) => void; readonly sections: Content }) {
  const feedback = place.page === "communityFeedback";
  const header = (
    <YStack>
      {sections}
      <TabStrip
        label="Community"
        first={false}
        compact={false}
        tabs={[
          plainTab({
            key: "workflows",
            label: "Workflows",
            selected: !feedback,
            onPress: () => {
              if (feedback) go({ page: "communityWorkflows" });
            },
          }),
          plainTab({
            key: "feedback",
            label: "Feedback",
            selected: feedback,
            onPress: () => {
              if (!feedback) go({ page: "communityFeedback", section: defaultFeedbackCategory });
            },
          }),
        ]}
      />
      {feedback && (
        <TabStrip
          label="Feedback"
          first={false}
          compact
          tabs={feedbackTabs.map(({ category, label }) =>
            plainTab({
              key: category,
              label,
              selected: place.section === category,
              onPress: () => {
                if (place.section !== category) go({ page: "communityFeedback", section: category });
              },
            }),
          )}
        />
      )}
    </YStack>
  );
  return (
    <PageUnder maybeHeader={Option.some(header)} keepDiagramInPlace={false}>
      {feedback ? <FeedbackPage key={place.section} section={place.section} /> : <CommunityWorkflows />}
    </PageUnder>
  );
}
