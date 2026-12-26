const PAGES = "src/pages/connectorPages.test.tsx";
const SETUP = "src/connectorPasskeySetup.test.ts";
const RULES = "src/connectorPasskeySetup.ts";
const CARD = "src/pages/ConnectorPasskeySetup.tsx";
const TAB = "src/pages/OrganizationConnectors.tsx";
const DATA = "src/organizationConnectorsData.ts";
const NPM = "src/pages/NpmTrustedPublishing.tsx";
const WEB = "browser:npmTrustedPublishing connectorAccounts";

export const breaks = [
  // For which site a passkey is added
  { what: "a setup step opens another site", file: RULES, from: "url.origin === `https://${rpId.toLowerCase()}` && ", to: "", tests: SETUP },
  { what: "a setup step opens for a site that is no domain", file: RULES, from: `  Option.filter(() => VALID_RP_ID.test(rpId)),\n`, to: ``, tests: SETUP },
  { what: "an address without encryption opens", file: RULES, from: `url.protocol === "https:" && `, to: ``, tests: SETUP },
  { what: "an address with a user in it opens", file: RULES, from: ` && url.username === "" && url.password === ""`, to: ``, tests: SETUP },
  { what: "an address with a control character opens", file: RULES, from: ` && !Array.from(address).some(isControl)`, to: ``, tests: SETUP },
  { what: "an address with a space before it opens", file: RULES, from: ` && address.trim() === address`, to: ``, tests: SETUP },
  { what: "the page links to what the server sent, unchecked", file: RULES, from: `maybeSetupUrl: getPasskeySetupUrl(passkeySetup),`, to: `maybeSetupUrl: passkeySetup.maybeSetupUrl,`, tests: PAGES },
  { what: "the outside page can reach back into the website", file: CARD, from: ` target="_blank" rel="noopener noreferrer"`, to: ` target="_blank"`, tests: PAGES },
  // Who may sign, and when
  { what: "a member is offered the setup", file: RULES, from: `  if (!canConnect) return { mode: "member-pending", status: "Not registered", detail: "Owners only" };\n`, to: ``, tests: PAGES },
  { what: "a member's devices are asked for", file: CARD, from: `platform === "web" && canConnect && !verified`, to: `platform === "web" && !verified`, tests: PAGES },
  { what: "a provider that is off can be confirmed by hand", file: RULES, from: `      return { kind: "disabled", platform: input.platform, canOpenSettings: input.canOpenProviderSettings };`, to: `      return input.manuallyConfirmed ? { kind: "enabled" } : { kind: "disabled", platform: input.platform, canOpenSettings: input.canOpenProviderSettings };`, tests: SETUP },
  { what: "the website goes on without a ready device", file: RULES, from: `webProviders.devices.length === 0 ? { kind: "web-blocked" } : `, to: ``, tests: PAGES },
  { what: "an ended session lets the person confirm by hand", file: RULES, from: ` && !isSessionEnded(read.error)`, to: ``, tests: SETUP },
  { what: "an unread list of devices counts as a server that can't tell", file: RULES, from: `      case "loading": return { kind: "checking", scope: "account" };`, to: `      case "loading": return { kind: "manual", platform: "web", confirmed: input.manuallyConfirmed, canOpenSettings: false };`, tests: PAGES },
  { what: "the key can be confirmed before the provider is on", file: CARD, from: `disabled={!view.actionsUnlocked || verifying}`, to: `disabled={verifying}`, tests: PAGES },
  { what: "the registry's page opens before the provider is on", file: CARD, from: `    if (!view.actionsUnlocked) return <SmallButton emphasis="secondary" disabled onPress={() => {}}>{view.openLabel}</SmallButton>;\n`, to: ``, tests: PAGES },
  { what: "an older check of the phone's provider wins", file: CARD, from: `      if (seq !== checkSeq.current) return;\n`, to: ``, tests: PAGES },
  { what: "coming back to the app checks nothing", file: CARD, from: `const stopForeground = onForeground(() => { refreshProviderStatus(); });`, to: `const stopForeground = onForeground(() => {});`, tests: PAGES },
  { what: "Jive isn't told that the phone's provider is on", file: CARD, from: `      if (Option.isSome(maybeToken)) passkeyProviderReporter.reportStatus(maybeToken.value, next);\n`, to: ``, tests: PAGES },
  { what: "a refusal reads as registered", file: RULES, from: `  if (reply.status !== "refused") return { verified: true };`, to: `  if (reply.status !== "completed") return { verified: true };`, tests: SETUP },
  { what: "a step the app doesn't know is offered", file: RULES, from: `_tag: Schema.Literal("OrganizationPasskey")`, to: `_tag: Schema.String`, tests: SETUP },
  { what: "the step completed isn't the one shown", file: CARD, from: `completion: passkeySetup.completion`, to: `completion: { _tag: "CompleteStep", step: "passkey" }`, tests: PAGES },
  { what: "a step without a time counts as done", file: RULES, from: `Option.exists(maybeCompletedAt, Predicate.isNumber)`, to: `Option.isSome(maybeCompletedAt)`, tests: SETUP },
  { what: "the app installs from an unchecked address", file: CARD, from: `getAndroidInstallUrl(android.url)`, to: `Option.some(android.url)`, tests: PAGES },
  { what: "the website's answer isn't checked for an error", file: CARD, from: `  if (!response.ok) return Option.none();\n`, to: ``, tests: PAGES },
  // For which package, and which account
  { what: "trusted publishing shows to a member", file: TAB, from: `catalog.canConnect && organization.name === "jive-sh" && connector.system`, to: `organization.name === "jive-sh" && connector.system`, tests: PAGES },
  { what: "trusted publishing shows in another organization", file: TAB, from: `organization.name === "jive-sh" && `, to: ``, tests: PAGES },
  { what: "trusted publishing shows for another system", file: TAB, from: ` && connector.system === "npm"`, to: ``, tests: PAGES },
  { what: "another account's packages show", file: NPM, from: `Option.fromUndefinedOr(all[connectionId])`, to: `Option.some(Object.values(all).flat())`, tests: PAGES },
  { what: "a package npm hasn't verified reads as verified", file: NPM, from: `{verified ? "✓ Verified" : "Not set up"}`, to: `{"✓ Verified"}`, tests: PAGES },
  // What only an owner may do with an account
  { what: "a member can disconnect, reassign and add accounts", file: TAB, from: `catalog.canConnect ? Option.some(action) : Option.none()`, to: `Option.some(action)`, tests: PAGES },
  { what: "an account is added where the app can't sign in", file: TAB, from: `Option.filter(forOwner(onAddAccount), () => Option.isSome(getSignInHere(connector)))`, to: `forOwner(onAddAccount)`, tests: PAGES },
  { what: "a member can tick resources", file: TAB, from: `disabled={!canConnect || isSigningIn}`, to: `disabled={isSigningIn}`, tests: PAGES },
  { what: "a member is offered an install", file: TAB, from: `{owner && <Actions>`, to: `{<Actions>`, tests: PAGES },
  { what: "an install goes ahead while it is blocked", file: TAB, from: `disabled={!availability.available || busy}`, to: `disabled={busy}`, tests: PAGES },
  { what: "disconnecting doesn't ask first", file: TAB, from: "aria-label={`Disconnect ${connector.name}`} onPress={() => setConfirming(true)}", to: "aria-label={`Disconnect ${connector.name}`} onPress={() => { disconnect(); }}", tests: PAGES },
  { what: "a refused disconnect reads as done", file: DATA, from: `  if (reply.status === "refused") throw new Problem("Not allowed");\n`, to: `  if (reply.status === "disconnected") return;\n`, tests: PAGES },
  { what: "a repository that wasn't changed reads as changed", file: DATA, from: `throw new Problem("Couldn’t change the repository’s account")`, to: `return`, tests: PAGES },
  // What a sign-in asks for
  { what: "a sign-in starts before the connector says what it allows", file: TAB, from: `disabled={!hasData(warning)}`, to: `disabled={false}`, tests: PAGES },
  { what: "nothing says what a new token stops", file: TAB, from: `[warning.data.warning, ...Option.toArray(getDroppedResourcesText({ enabled, requested }))]`, to: `[warning.data.warning]`, tests: PAGES },
  { what: "a connector for the extension signs in here", file: DATA, from: ` && connectHosts.includes("app")`, to: ``, tests: PAGES },
  { what: "a sign-in that comes back to a page starts here", file: DATA, from: `steps[0].kind === "device-code" && `, to: ``, tests: PAGES },
  { what: "a working account signs in again", file: TAB, from: `Option.exists(maybeAccount, ({ status }) => status !== "SignInExpired")`, to: `false`, tests: PAGES },
  { what: "an expired sign-in reads as connected", file: "src/connectorAccountStatus.ts", from: `    onSome: ({ _tag }) => _tag,`, to: `    onSome: () => "Connected",`, tests: PAGES },
  { what: "the page of a package installed twice opens one of them", file: TAB, from: `installedForPackage.length === 1 ? Arr.head(installedForPackage) : Option.none()`, to: `Arr.head(installedForPackage)`, tests: PAGES },
  // The same on the website
  { what: "the website's link opens another site", file: RULES, from: "url.origin === `https://${rpId.toLowerCase()}` && ", to: "url.origin !== `https://${rpId.toLowerCase()}` && ", tests: WEB },
  { what: "the website's setup unlocks without a device", file: RULES, from: `webProviders.devices.length === 0 ? { kind: "web-blocked" } : `, to: ``, tests: WEB },
];
