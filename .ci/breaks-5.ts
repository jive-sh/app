const PAGES = "src/pages/workflowPages.test.tsx";
const PLACE = "src/place src/pages/workflowPages.test.tsx";
const RUNS = "src/workflowRuns.test.ts src/pages/workflowRunTexts.test.ts";

export const breaks = [
  // What only an owner may do
  { what: "a member is offered to stop the workflows", file: "src/pages/OrganizationWorkflowPause.tsx", from: `{canManage && <XStack>`, to: `{<XStack>`, tests: PAGES },
  { what: "a member is offered to set the spending limit", file: "src/pages/OrganizationSpendingLimit.tsx", from: `{canManage && Option.match(`, to: `{Option.match(`, tests: PAGES },
  { what: "a member counts as an owner", file: "src/pages/OrganizationWorkflows.tsx", from: `Option.exists(maybeGroups, ({ canConnect }) => canConnect)`, to: `Option.isSome(maybeGroups)`, tests: PAGES },
  // Limits
  { what: "a text that is no number is sent as a limit", file: "src/pages/OrganizationSpendingLimit.tsx", from: `!/^(?:\\d+(?:\\.\\d*)?|\\.\\d+)$/.test(raw) || `, to: ``, tests: PAGES },
  { what: "no overall limit reads as a limit", file: "src/organizationWorkflowView.ts", from: `Schema.encodeKeys({ maybeLimit: "limit", maybePer: "per" }),`, to: `Schema.encodeKeys({ maybeLimit: "per", maybePer: "limit" }),`, tests: PAGES },
  { what: "the definition's run limit isn't gone back to", file: "src/pages/OrganizationWorkflows.tsx", from: `onPress={() => setLimit(Option.none())}`, to: `onPress={() => setLimit(maybeLimit)}`, tests: PAGES },
  { what: "a limit goes under none", file: "src/pages/OrganizationWorkflows.tsx", from: `disabled={saving || budgets[budget].limit === 0}`, to: `disabled={saving}`, tests: PAGES },
  { what: "a change that failed says nothing", file: "src/pages/OrganizationWorkflows.tsx", from: `      setProblem(Option.some(failureOf(cause)));`, to: `      setProblem(Option.none());`, tests: PAGES },
  // Addresses
  { what: "a workflow's address opens outside its tab", file: "src/place/parse.ts", from: `Option.filter(() => tab === "workflows")`, to: `Option.filter(() => tab !== "users")`, tests: PLACE },
  { what: "a comment is named without its element", file: "src/place/parse.ts", from: `Option.flatMap(maybeElement, () => getQueryValue({ query, key: "comment" }))`, to: `getQueryValue({ query, key: "comment" })`, tests: PLACE },
  { what: "an empty value counts as one", file: "src/place/parse.ts", from: `Option.filter((value) => value !== "")`, to: `Option.filter(() => true)`, tests: PLACE },
  { what: "an address loses its version", file: "src/place/parse.ts", from: `    ...(version === CURRENT_VERSION ? [] : [pair("version")(version)]),\n`, to: ``, tests: PLACE },
  { what: "opening a step keeps the open comment", file: "src/pages/OrganizationWorkflows.tsx", from: `({ ...currentWorkflow(workflow), version, subSteps });`, to: `({ ...currentWorkflow(workflow), version, subSteps, maybeElement: Option.some("step:draftReply") });`, tests: PAGES },
  // Versions
  { what: "a proposal that is gone reads as loading", file: "src/pages/OrganizationWorkflows.tsx", from: `onNone: () => <Row><Dim>This workflow version is unavailable.</Dim></Row>`, to: `onNone: () => <Row><Spinner color="color" /></Row>`, tests: PAGES },
  { what: "a step's workflow falls back to today's version", file: "src/pages/OrganizationWorkflows.tsx", from: `const read = live ? registered : proposed;\n  const maybeGraph`, to: `const read = registered;\n  const maybeGraph`, tests: PAGES },
  { what: "an answer this version can't read counts as none", file: "src/convex/liveRead.ts", from: `onFailure: (error): LiveRead<U> => LiveRead.Failed({ error }),`, to: `onFailure: (): LiveRead<U> => LiveRead.Loading(),`, tests: "src/convex/liveRead.test.ts" },
  { what: "a graph that can't be read reads as gone", file: "src/organizationWorkflowView.ts", from: `const readDrawn = Schema.decodeUnknownSync(Schema.OptionFromNullOr(Drawn));`, to: `const readDrawn = (answer: unknown) => Option.flatten(Schema.decodeUnknownOption(Schema.OptionFromNullOr(Drawn))(answer));`, tests: PAGES },
  // Comments
  { what: "a reply starts a conversation", file: "src/pages/CommentSheet.tsx", from: `onSend={post(Option.some(conversation))}`, to: `onSend={post(Option.none())}`, tests: PAGES },
  { what: "any agent's comment can be approved as a plan", file: "src/pages/CommentSheet.tsx", from: `comment.author.kind === "agent" && comment.text.startsWith("🤖: **Plan**")`, to: `comment.text !== ""`, tests: PAGES },
  { what: "what was typed is lost when it isn't sent", file: "src/pages/CommentSheet.tsx", from: `    setSending(true);\n`, to: `    setSending(true);\n    setText("");\n`, tests: PAGES },
  // Figures
  { what: "a run without an end reads as gone on", file: "src/workflowRuns.ts", from: `...(withoutEndState > 0 ? [`, to: `...(withoutEndState > 99 ? [`, tests: RUNS },
  { what: "no run stopped, and one is named", file: "src/workflowRuns.ts", from: `Math.max(1, ...steps`, to: `Math.max(0, ...steps`, tests: RUNS + " " + PAGES },
  { what: "a failed run reads as ended", file: "src/pages/workflowRunTexts.ts", from: `  if (Option.isSome(maybeError)) return "✗ Failed";\n`, to: ``, tests: RUNS },
  { what: "a resource nobody used reads as unknown", file: "src/pages/OrganizationWorkflows.tsx", from: "  if (use.status === \"unused\") return <Value>{`○ ${label} · Not used yet`}</Value>;", to: "  if (use.status === \"unused\") return <Value>{`${label} · ${UNKNOWN}`}</Value>;", tests: PAGES },
  // Adding a workflow
  { what: "a workflow is added before one is chosen", file: "src/pages/WorkflowSetup.tsx", from: `    if (Option.isNone(maybeChosen)) return Option.some("Choose a workflow");\n`, to: ``, tests: PAGES },
  { what: "a repository that can't be written to takes a workflow", file: "src/pages/WorkflowSetup.tsx", from: `availability.available ? Option.none() : Option.some(availability.reason)`, to: `Option.none()`, tests: PAGES },
  { what: "a package's address that isn't GitHub's opens", file: "src/pages/OrganizationWorkflows.tsx", from: `Option.match(Option.filter(maybeRepository, isRepositoryPage), {`, to: `Option.match(maybeRepository, {`, tests: PAGES },
];
