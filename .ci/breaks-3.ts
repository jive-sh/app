const ACCOUNT = "src/pages/accountPages.test.tsx";
const COMMUNITY = "src/pages/communityPages.test.tsx";
const PLACE = "src/place";

export const breaks = [
  // The account's preferences
  { what: "a refused choice keeps an ended session", file: "src/accountPreferences.ts", from: `if (isSessionEnded(cause)) endSession(token);\n        else setUnsaved`, to: `setUnsaved`, tests: ACCOUNT },
  { what: "an older version's preferences go to an account that signed out meanwhile", file: "src/accountPreferences.ts", from: `  if (!await sessionIsCurrent(sessionToken)) return;\n`, to: ``, tests: ACCOUNT },
  { what: "an older version's preference replaces the account's own", file: "src/accountPreferences.ts", from: `Option.isSome(maybeSaved) ? Option.none() : maybeLegacy`, to: `Option.isSome(maybeLegacy) ? maybeLegacy : Option.none()`, tests: ACCOUNT },
  { what: "a text that is no theme is sent as one", file: "src/preferences.ts", from: `Arr.findFirst(choices, (choice) => choice === text)`, to: `Arr.findFirst(choices, () => true)`, tests: ACCOUNT },
  { what: "a choice that wasn't saved says nothing", file: "src/pages/PreferencesPage.tsx", from: `drawSome(maybeProblem, `, to: `drawSome(Option.filter(maybeProblem, () => false), `, tests: ACCOUNT },
  // The last page and links
  { what: "the last page of another account opens", file: "src/place/lastPlace.ts", from: `  if (username !== account.username || createdAt !== account.createdAt) return sessions;\n`, to: ``, tests: PLACE + " " + ACCOUNT },
  { what: "the last page isn't kept", file: "src/place/index.ts", from: `restoreLastPlace({ account: { username, createdAt }, maybeSaved })`, to: `restoreLastPlace({ account: { username, createdAt }, maybeSaved: Option.none() })`, tests: ACCOUNT },
  { what: "a link of another website opens a page", file: "src/place/lastPlace.ts", from: `  if (!/^https:\\/\\/jive\\.sh(?:[/?#]|$)/i.test(url)) return Option.none();\n`, to: ``, tests: PLACE },
  { what: "a sign-in link counts as a page", file: "src/place/lastPlace.ts", from: `if (place.page === "linkedDevices" && !`, to: `if (place.page === "keychain" && !`, tests: PLACE },
  { what: "a link that opened the app is ignored", file: "src/place/index.ts", from: `    if (Option.isSome(maybeUrl)) openLink(maybeUrl.value);\n`, to: ``, tests: "src/pages/accountPages.test.tsx" },
  // Sessions
  { what: "a device that is no session admin offers to end other sessions", file: "src/pages/SessionsPage.tsx", from: `const canEnd = !thisDevice && props.canManage;`, to: `const canEnd = !thisDevice;`, tests: ACCOUNT },
  { what: "forgetting a device doesn't ask first", file: "src/pages/SessionsPage.tsx", from: `onForget={() => setForgetting(Option.some(deviceId))}`, to: `onForget={() => changeRow(() => forgetDevice(deviceId))}`, tests: ACCOUNT },
  { what: "an untrusted machine reads as trusted", file: "src/pages/SessionsPage.tsx", from: `const canUntrust = Option.contains(maybeTrusted, true);`, to: `const canUntrust = Option.isSome(maybeTrusted);`, tests: ACCOUNT },
  { what: "a list that can't be read says nothing", file: "src/pages/SessionsPage.tsx", from: `{query._tag === "Failed" && `, to: `{query._tag === "Loading" && `, tests: ACCOUNT },
  // The request to sign in
  { what: "a request that names no machine doesn't stand out", file: "src/pages/SignInRequestDetails.tsx", from: `{isUnidentified || Option.exists(`, to: `{Option.exists(`, tests: ACCOUNT },
  { what: "an untrusted machine's request reads as trusted", file: "src/pages/SignInRequestDetails.tsx", from: `({ trusted }) => !trusted`, to: `() => false`, tests: ACCOUNT },
  { what: "the machine's key is left out", file: "src/pages/SignInRequestDetails.tsx", from: "onSome: (keyName) => `${machine.name} · key ${keyName}`", to: "onSome: () => machine.name", tests: ACCOUNT },
  // Keychain and Profile
  { what: "the only passkey can be removed", file: "src/pages/KeychainPage.tsx", from: `{passkeys.length > 1 && `, to: `{passkeys.length > 0 && `, tests: ACCOUNT },
  { what: "removing a passkey doesn't say what it signs out", file: "src/pages/KeychainPage.tsx", from: `removal.endsSessions.length > 0`, to: `removal.endsSessions.length > 9`, tests: ACCOUNT },
  { what: "a cleared Git username isn't sent as null", file: "src/pages/ProfilePage.tsx", from: `const getTyped = Option.liftPredicate((text: string) => text !== "");`, to: `const getTyped = (text: string) => Option.some(text);`, tests: ACCOUNT },
  { what: "an unchanged part of the Git identity is sent", file: "src/gitIdentity.ts", from: `isSame(before.maybeEmail, after.maybeEmail) ? {} : `, to: ``, tests: ACCOUNT },
  // Community
  { what: "a package's address that isn't https opens", file: "src/pages/CommunityWorkflows.tsx", from: `protocol === "https:" && `, to: `protocol !== "" && `, tests: COMMUNITY },
  { what: "an address with credentials opens", file: "src/pages/CommunityWorkflows.tsx", from: ` && username === "" && password === ""`, to: ` && [username, password].length === 2`, tests: COMMUNITY },
  { what: "an address with credentials in a post becomes a link", file: "src/pages/splitFeedbackText.ts", from: `username === "" && password === ""`, to: `[username, password].length === 2`, tests: "src/pages/splitFeedbackText.test.ts" },
  { what: "anybody's post can be edited", file: "src/pages/FeedbackPage.tsx", from: `maybeEdit={post.canEdit ? Option.some(`, to: `maybeEdit={post.body !== "" ? Option.some(`, tests: COMMUNITY },
  { what: "a cleared package isn't sent as null", file: "src/pages/FeedbackPage.tsx", from: `  Cleared: () => Schema.encodeSync(SentPackage)({ maybePackageName: Option.none() }),`, to: `  Cleared: () => ({}),`, tests: COMMUNITY },
  { what: "a package that stays is sent again", file: "src/pages/FeedbackComposer.tsx", from: `  if (isSameText(maybeBefore, maybeName)) return PackageChange.Kept();\n`, to: ``, tests: COMMUNITY },
  { what: "a refused cursor shows an error", file: "src/feedbackPages.ts", from: `if (Option.exists(maybeError, isInvalidCursor)) {`, to: `if (id < 0) {`, tests: COMMUNITY },
  { what: "a page that must be split is shown whole", file: "src/feedbackPages.ts", from: `status === "SplitRequired" || status === "SplitRecommended"`, to: `status === "SplitRecommended"`, tests: COMMUNITY },
  { what: "the first page is asked for without a cursor", file: "src/feedbackPages.ts", from: `maybeCursor: Schema.OptionFromNullOr(Schema.String)`, to: `maybeCursor: Schema.OptionFromOptionalKey(Schema.String)`, tests: COMMUNITY },
  // The frame
  { what: "a page starts under the status bar", file: "src/insets/topInset.ts", from: `(height) => height > 0`, to: `() => true`, tests: "src/insets" },
  { what: "a closed keyboard covers the app", file: "src/keyboard/reveal.ts", from: `onNone: () => 0,`, to: `onNone: () => appBottom,`, tests: "src/keyboard" },
  { what: "the header is left out", file: "src/pages/Screen.tsx", from: `{Option.getOrElse(maybeHeader, () => <></>)}`, to: ``, tests: COMMUNITY },
];
