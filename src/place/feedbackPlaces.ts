import { Array as Arr, Option } from "effect";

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

/** The category a path names, the default one for any other text. */
export const feedbackCategoryOf = (text: string): FeedbackCategory =>
  Option.getOrElse(
    Arr.findFirst(categories, (category) => category === text),
    () => defaultFeedbackCategory,
  );
