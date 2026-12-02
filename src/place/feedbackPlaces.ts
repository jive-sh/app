const categories = ["platform", "workflows", "connectors", "abstractions"] as const;
export type FeedbackCategory = (typeof categories)[number];

const labels: Readonly<Record<FeedbackCategory, string>> = {
  platform: "Platform",
  workflows: "Workflows",
  connectors: "Connectors",
  abstractions: "Abstractions",
};

export const feedbackTabs = categories.map((category) => ({ category, label: labels[category] }));
export const defaultFeedbackCategory: FeedbackCategory = "platform";

export function feedbackCategoryOf(value: string | undefined): FeedbackCategory {
  return categories.find((category) => category === value) ?? defaultFeedbackCategory;
}
