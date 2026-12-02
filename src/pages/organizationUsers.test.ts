import { expect, test } from "bun:test";
import { ORGANIZATION_TABS } from "../place/parse";
import { tabShare } from "../theme/tabShare";

test("Users is a tab of every organization, the last", () => {
  expect([...ORGANIZATION_TABS]).toEqual(["connectors", "workflows", "billing", "users"]);
});

test.each(["flat", "boxed"] as const)("the longest name has the most room: %s", (style) => {
  const share = (label: string) => tabShare({ label, tabs: ORGANIZATION_TABS.length, style });
  expect(share("Connectors")).toBeGreaterThan(share("Users"));
});
