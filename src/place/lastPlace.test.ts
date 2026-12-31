import { expect, test } from "bun:test";
import { Option } from "effect";
import { encodeLastPlace, getLinkedPlace, restoreLastPlace } from "./lastPlace";
import { APPROVALS, currentWorkflow, type Place } from "./parse";

const account = { username: "amber-river-stone", createdAt: 17 };
const workflow: Place = {
  page: "organization",
  name: "jive-sh",
  tab: "workflows",
  maybeConnector: Option.none(),
  maybeWorkflow: Option.some({
    workflow: "commentAnswering",
    version: "pull/12",
    subSteps: ["outer", "inner"],
    maybeElement: Option.some("step:judge"),
    maybeComment: Option.some("c"),
  }),
};

test.each<{ name: string; place: Place }>([
  { name: "a comment in a nested workflow proposal", place: workflow },
  {
    name: "a specific connector",
    place: { page: "organization", name: "jive-sh", tab: "connectors", maybeConnector: Option.some("convex"), maybeWorkflow: Option.none() },
  },
  {
    name: "the organization's Billing tab",
    place: { page: "organization", name: "a & b", tab: "billing", maybeConnector: Option.none(), maybeWorkflow: Option.none() },
  },
  { name: "Community feedback", place: { page: "communityFeedback", section: "connectors" } },
  { name: "Preferences", place: { page: "preferences" } },
  { name: "Sessions after navigating back", place: { page: "linkedDevices" } },
])("a new launch restores $name", ({ place }) => {
  expect(restoreLastPlace({ account, maybeSaved: Option.some(encodeLastPlace({ account, place })) })).toEqual(place);
});

test("an open request to approve an action is saved as its list", () => {
  const place: Place = { page: "approvals", maybeRequest: Option.some({ organization: "northwind", challengeId: "tfa_1" }) };
  const saved = encodeLastPlace({ account, place });
  expect(JSON.parse(saved)).toEqual({ ...account, path: "/approvals" });
  expect(restoreLastPlace({ account, maybeSaved: Option.some(saved) })).toEqual(APPROVALS);
});

test("the saved record contains only the account identity and canonical page path", () => {
  const signedIn = { ...account, passkeys: [{ credentialId: "secret" }], token: "secret" };
  const place = { ...workflow, approval: "secret", draft: "secret" };
  expect(JSON.parse(encodeLastPlace({ account: signedIn, place }))).toEqual({
    ...account,
    path: "/organizations?name=jive-sh&tab=workflows&workflow=commentAnswering&version=pull%2F12&subworkflow=outer&subworkflow=inner&element=step%3Ajudge&comment=c",
  });
});

test("a different account never resumes the workflow, even with a reused username", () => {
  const maybeSaved = Option.some(encodeLastPlace({ account, place: workflow }));
  for (const other of [
    { ...account, username: "other" },
    { ...account, createdAt: 18 },
  ]) {
    expect(restoreLastPlace({ account: other, maybeSaved })).toEqual({ page: "linkedDevices" });
  }
});

test("missing, corrupt, obsolete and one-time destinations fall back to Sessions", () => {
  const paths = [
    "/old",
    "/organizations?name=demo&tab=retired",
    "/organizations?name=%",
    "/organizations?name=\ud800",
    "/login?request=id&approval=secret",
    "/add-phone?request=id&claim=secret",
    "/profile?claim=secret",
  ];
  expect(restoreLastPlace({ account, maybeSaved: Option.none() })).toEqual({ page: "linkedDevices" });
  for (const saved of ["{", "{}", ...paths.map((path) => JSON.stringify({ ...account, path }))]) {
    expect(restoreLastPlace({ account, maybeSaved: Option.some(saved) })).toEqual({ page: "linkedDevices" });
  }
});

test("explicit native links identify their page without claiming a visit or an external URL", () => {
  expect(getLinkedPlace("https://jive.sh/")).toEqual(Option.some({ page: "linkedDevices" }));
  expect(getLinkedPlace("https://jive.sh/organizations?name=jive-sh&connector=convex")).toEqual(
    Option.some({
      page: "organization",
      name: "jive-sh",
      tab: "connectors",
      maybeConnector: Option.some("convex"),
      maybeWorkflow: Option.none(),
    }),
  );
  expect(getLinkedPlace("https://jive.sh/organizations?name=jive-sh&tab=workflows&workflow=commentAnswering")).toEqual(
    Option.some({
      page: "organization",
      name: "jive-sh",
      tab: "workflows",
      maybeConnector: Option.none(),
      maybeWorkflow: Option.some(currentWorkflow("commentAnswering")),
    }),
  );
  for (const url of ["https://jive.sh/login?request=id", "https://jive.sh/add-phone?request=id&claim=secret", "https://jive.sh.example/profile"]) {
    expect(getLinkedPlace(url)).toEqual(Option.none());
  }
});
