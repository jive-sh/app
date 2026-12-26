const PAGES = "src/pages/organizationPages.test.tsx";

export const breaks = [
  // Signing in to a connector
  { what: "a sign-in's address that isn't https opens", file: "src/connectorSignIn.ts", from: `protocol === "https:" && hostname`, to: `hostname`, tests: "src/connectorSignIn.test.ts" },
  { what: "a sign-in's address with credentials opens", file: "src/connectorSignIn.ts", from: ` && username === "" && password === ""`, to: ` && [username, password].length === 2`, tests: "src/connectorSignIn.test.ts" },
  { what: "a sign-in's address isn't checked before it is offered", file: "src/pages/ConnectorConnection.tsx", from: `        connectorApprovalUrl(reply.step);\n`, to: ``, tests: PAGES },
  { what: "a sign-in goes on another way than declared", file: "src/pages/ConnectorConnection.tsx", from: `        if (reply.step.kind !== declaration.steps[0].kind) throw new Problem("Invalid sign-in step");\n`, to: ``, tests: PAGES },
  { what: "a sign-in is waited for after its time", file: "src/pages/ConnectorConnection.tsx", from: `      if (Date.now() >= request.step.expiresAt) return end();\n`, to: ``, tests: PAGES },
  { what: "another connector's account is taken", file: "src/pages/RequiredResourcesStep.tsx", from: `    if (Option.isNone(getConnectionOf({ mount, connectionId }))) return setProblem(Option.some("Not allowed"));\n`, to: ``, tests: PAGES },
  { what: "a prefix of a mount counts as the mount", file: "src/connectorSignIn.ts", from: "connectionId.startsWith(`${mount}:`)", to: "connectionId.startsWith(mount)", tests: "src/connectorSignIn.test.ts" },
  { what: "a choice that isn't offered is sent", file: "src/connectorSignIn.ts", from: `(choice) => input.options.includes(choice)`, to: `() => true`, tests: "src/connectorSignIn.test.ts" },
  { what: "a missing field is sent", file: "src/connectorSignIn.ts", from: `Option.filter((text) => text !== "")`, to: `Option.filter(() => true)`, tests: "src/connectorSignIn.test.ts" },
  { what: "nothing says what a new sign-in stops", file: "src/connectorResources.ts", from: `!requestedKeys.has(resourceKey(resource))`, to: `resource.label === ""`, tests: "src/connectorResources.test.ts" },
  // Required resources
  { what: "a member is asked to choose a required resource", file: "src/connectorResources.ts", from: `input.role === "owner" && `, to: ``, tests: "src/connectorResources.test.ts" },
  { what: "an owner who may not connect is offered to", file: "src/pages/RequiredResourcesStep.tsx", from: `!groups.data.canConnect || connectors.length === 0`, to: `connectors.length === 0`, tests: PAGES },
  { what: "a choice Jive refused counts as made", file: "src/pages/RequiredResourcesStep.tsx", from: `answer.status === "refused" ? maybePrevious : Option.none()`, to: `Option.none()`, tests: PAGES },
  // Users
  { what: "a member is offered an owner's actions", file: "src/pages/OrganizationUsers.tsx", from: `if (!isOwner || (role`, to: `if ((role`, tests: PAGES },
  { what: "the last owner can be removed", file: "src/pages/OrganizationUsers.tsx", from: `(role === "owner" && ownerCount === 1)`, to: `(role === "owner" && ownerCount === 0)`, tests: PAGES },
  { what: "a member can add users", file: "src/pages/OrganizationUsers.tsx", from: `{isOwner && <AddUser`, to: `{<AddUser`, tests: PAGES },
  { what: "removing a user doesn't ask first", file: "src/pages/OrganizationUsers.tsx", from: "<RowAction aria-label={`Remove ${username}`} onPress={() => setRemoving(Option.some(username))}>", to: "<RowAction aria-label={`Remove ${username}`} onPress={() => { change(user, () => removeUser({ name, username }), you); }}>", tests: PAGES },
  { what: "leaving an organization stays on it", file: "src/pages/OrganizationUsers.tsx", from: `      if (leaves) return await onLeft();\n`, to: ``, tests: PAGES },
  // Billing
  { what: "an organization is created before its card", file: "src/pages/NewOrganizationForm.tsx", from: ` disabled={waitsForCard} `, to: ` `, tests: PAGES },
  { what: "a disabled button can be pressed", file: "src/theme/components.tsx", from: `{...(isOn(maybeDisabled) ? { opacity: 0.55 } : { onPress })}`, to: `opacity={isOn(maybeDisabled) ? 0.55 : 1} onPress={onPress}`, tests: PAGES },
  { what: "a platform admin is asked for a card", file: "src/billingTexts.ts", from: `Option.contains(Option.fromUndefinedOr(billing.status), "cardOnFile")`, to: `billing.managed.status === "allowed"`, tests: "src/billingTexts.test.ts" },
  { what: "a failed payment reads as a saved card", file: "src/pages/OrganizationBilling.tsx", from: `const paymentFailed = Option.contains(`, to: `const paymentFailed = !Option.contains(`, tests: PAGES },
  { what: "an unknown figure reads as none used", file: "src/pages/organizationTexts.ts", from: `onNone: () => UNKNOWN, onSome: figureOf`, to: `onNone: () => figureOf(0), onSome: figureOf`, tests: "src/pages/organizationTexts.test.ts" },
  // Adding packages
  { what: "a commit's address leaves GitHub's repositories", file: "src/pages/AddConnector.tsx", from: String.raw`(?!\.{1,2}$)`, to: ``, tests: PAGES },
  { what: "a repository that can't be written to is offered", file: "src/organizationDependenciesData.ts", from: `() => settle({ available: false, reason: unavailable })`, to: `() => settle({ available: true })`, tests: "src/pages/workflowPages.test.tsx" },
  { what: "a refusal by the server counts as added", file: "src/organizationDependenciesData.ts", from: `  if (answer.status === "refused") {`, to: `  if (answer.status === "refused" && answer.reason === "") {`, tests: PAGES },
];
