import type { ReactNode } from "react";
import type { CommunityPlace, Place } from "../place";
import { defaultFeedbackCategory, feedbackTabs } from "../place/feedbackPlaces";
import { TabStrip } from "../theme/TabStrip";
import { YStack } from "../theme/tamagui";
import { CommunityWorkflows } from "./CommunityWorkflows";
import { FeedbackPage } from "./FeedbackPage";
import { Page } from "./Screen";

export function CommunityHome({ place, go, sections }: {
  readonly place: CommunityPlace;
  readonly go: (place: Place) => void;
  readonly sections: ReactNode;
}) {
  const feedback = place.page === "communityFeedback";
  return (
    <Page header={<YStack>
      {sections}
      <TabStrip label="Community" tabs={[
        { key: "workflows", label: "Workflows", selected: !feedback, onPress: () => { if (feedback) go({ page: "communityWorkflows" }); } },
        { key: "feedback", label: "Feedback", selected: feedback, onPress: () => { if (!feedback) go({ page: "communityFeedback", section: defaultFeedbackCategory }); } },
      ]} />
      {feedback ? <TabStrip label="Feedback" compact tabs={feedbackTabs.map(({ category, label }) => ({
        key: category, label, selected: place.section === category,
        onPress: () => { if (place.section !== category) go({ page: "communityFeedback", section: category }); },
      }))} /> : null}
    </YStack>}>
      {feedback ? <FeedbackPage key={place.section} section={place.section} /> : <CommunityWorkflows />}
    </Page>
  );
}
