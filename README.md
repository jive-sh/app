# @jive-sh/app

Jive's website at `jive.sh` and its Android app: only the frontend, one [Expo](https://expo.dev) app extending
[`jive-abstract-app-expo`](https://github.com/jive-sh/jive-abstract-app-expo), whose pipeline exports the web app to
EAS Hosting and builds the Android app (`sh.jive.app`) on EAS Build as an internally distributed APK. Everything it shows comes from [`@jive-sh/server`](https://github.com/jive-sh/server), called
through its published client, `@jive-sh/server-client`, whose `convexUrl` is the server's address.

## Pages

| Path | What it does |
| --- | --- |
| The home page | Signed out, Create an account or Sign in with a `jive.sh` passkey. Signed in, **Account**, **Organizations** and **Community** are the main tabs. Account contains **Sessions**, **Keychain**, **Preferences** and **Profile**. Organizations has a selector and **Connectors**, **Workflows**, **Billing**, **Teams** and **Settings**. The website stores the page in its address. Reopening the app returns you to your last page in the same session, including the selected organization and workflow. A link or notification opens its own destination. |
| `/`, Account › Sessions | The current device appears first. Each row has its name, its live session's start time when there is one, and **Online now** or **Last seen**. Computer trust, keys, Rename and History remain in the row. The current device always has **Log out**. Its **Session admin** switch asks for a passkey when turned on. Session admins can log out or forget another device. Forget asks for confirmation and removes the device from the list. |
| `/keychain`, Account › Keychain | Lists the account’s passkeys from `keychain:list`, with each name and the dates it was added and last used. You can rename any passkey. If you have more than one, **Remove** shows which devices will sign out and asks you to confirm with another passkey. **Add a passkey** asks for an existing passkey before creating one on this device. |
| `/preferences`, Account › Preferences | **Username**, what the account is shown as; **Tab style**, Flat (the default: the open tab is bold with a bar under it) or Boxed (ozy-app's: each tab a box, the open one filled and bold), and **Appearance**, System, Light or Dark; System follows the browser's or phone's setting; and one of six themes (Ink, Slate, Paper, Terminal, Bloom, Bold), each shown as a live swatch of a strip, a row and a button. A theme is one Tamagui theme per scheme and one font (`tamagui.config.ts`), from its palette, radius, weights, face and border (`src/theme/palettes.ts`), whose test holds every text at 4.5:1 and every chosen thing apart from an unchosen one by lightness. All are saved to the account (`accounts:setPreferences`) and apply at once. A choice that can't be saved, or whose save isn't answered within 30 seconds, goes back to the last one the server confirmed, and the page says which of the two happened. |
| `/review/skill-refinement`, anyone | A workflow design to review, signed in or not: today's skill refinement and the proposed one, drawn by `@jive-sh/workflow-platform`'s renderer from their graphs (`src/reviews`), with **Today**, **Proposed** and, 1000 px wide or more, **Side by side**. What the proposal adds, removes and changes is tagged NEW, REMOVED and CHANGED with an outline of its own. Hover over a connection to trace it. Click or tap a path to keep it highlighted. Tap empty space to clear the highlight. Drag either diagram to pan both, or zoom each independently. Tapping an element names it at the foot of the screen with **Comment**, which opens its comments on jive-sh's Workflows tab (sign-in needed there), where each comment goes to the comment-answering workflow. Website only. |
| `/login` | The login page: the same screen as `/`; once signed in, the address becomes `/`. Any other page's address stays. |
| `/community`, Community › Workflows | Public workflow packages from the Jive server, sorted by package name. Each row opens npm and has a separate Repository link when available. |
| `/community/feedback`, Community › Feedback | Signed-in forum for Platform, Workflows, Connectors and Abstractions. Post, comment, or change a vote. A post under Workflows, Connectors or Abstractions can name the public package it is about, picked from Jive’s list, or typed while the list can’t be loaded. Posts and comments are plain text with links that open on a tap. |
| `/login?request=<id>` | A program on this person's machine (a CLI or the Jive daemon) is waiting to be signed in: **Approve Sign-In?** over the same labeled fields for every request, from `signInRequests:describe`, each reading "unknown" when the request doesn't carry it: **jive version**; **device**, the nickname the account gave the machine or its operating system's name, with its key's three-word name, which a copied nickname can't fake; **trust**, ✓ Trusted, or ⚠ Not trusted on a highlighted box (they differ in symbol, words and shape, not color alone); **location (unverified)**; **IP address (unverified)**; **time**; and **asked by**, each program that asked as its chain from the oldest ancestor to the direct caller. Approve asks for the passkey, which approves it. A direct requester link carries its approval secret. A notification or an in-app request uses a session admin’s passkey and preserves that session. Only a session admin can refuse. For a machine the account doesn't trust yet it also offers **Trust this machine**, unticked, with a Nickname field starting at the machine's name, sent as `trustedMachineName`. Trust changes only a label: every sign-in still asks for the passkey. In the app, the same screen opens from a `https://jive.sh/login?request=<id>` link (App Links) or a sign-in notification; from a notification it asks for the passkey at once, leaving the machine's trust as it was. A request that expired reads **Sign-In Request Expired** over the same fields, as the page last showed them, with nothing to approve, refuse or trust, for as long as the account keeps its login history (`signInRequests:describeExpired`). Only the signed-in account it asked sees them. Signed out, on another account, for a request that was approved, refused or never existed, and on a server from before that function, the page says only that the request can’t be approved. |
| `/organizations`, Organizations | One tab naming the chosen organization, with ▾. Pressing it drops the list of the account's organizations (`organizations:list`), the chosen one marked ✓ and **+ New** last, and dims the page under it. Choosing another keeps the open tab. Under it is the third level, the same strip (`src/theme/TabStrip.tsx`): **Connectors**, **Workflows**, **Billing**, **Teams** (`?tab=teams`, also accepting legacy `?tab=users`) and **Settings** (`?tab=settings`). It isn't drawn while the list is open, while an organization is awaiting its first deploy (`awaitingFirstDeploy === true`, which renders only **Settings** with an **Awaiting deployment from \<owner\>/\<name\>** status banner), on **+ New**, or for an organization that isn't there. With nothing chosen it shows the first organization, or the new-organization form when there is none. |
| `/organizations?name=<name>`, Connectors | Each connector has a row, with each account’s name, connection type (when known) and status on one line below it. An account without a name shows its canonical ID, or else its connection ID. Accounts of one connector with the same name and type also show that ID. The possible statuses are **Connected**, **Setup incomplete** or **Sign-in expired**, as the organization's server answers them (`status` in `connectors:groups`). A connector with no account reads **Not connected**, and one the organization hasn't installed **Not installed**. `jive-connector-skill-sync` is listed only where it is installed (`src/connectorPackages.ts`). Selecting a connector opens a compact breadcrumb view (`‹ Connectors / <Name>`): when no account is connected it shows **No accounts connected.** and a primary **Connect** button (with no inline permission checkboxes); when one or more accounts are connected it lists every account separated by dividers with its **Connection type**, non-color-only status pill (**⚠ Setup incomplete** or **⚠ Sign-in expired** when not connected), **Account**, full-width **Permissions** grouped by monospaced provider name, **Used by** (from `account.usedBy`, falling back to repository account pins on older servers), and a secondary **+ Add connection** button. Selecting **Connect** or **+ Add connection** opens **New connection** (`‹ <Name> / New`), where you can choose a **Connection type** if the connector offers several. Each choice shows its description and asks for its own inputs. Permissions declaring `neededFor` display **Needed for: \<labels\>** and start automatically pre-checked while permissions with empty `neededFor` start unchecked, grouped by provider with exact permissions underneath, alongside any declared inputs, the `connectors:request` scope warning, and **Connect** / **Cancel**. Selecting a connected account opens its modify screen (`‹ <Name> / <Account>`), the only place that shows setup instructions, first on the page under **Setup** (below). It shows the account’s connection type (with **⚠ Sign-in expired** beside it when it is), lets you choose one if the server hasn’t recorded it, and includes permission checkboxes (each row as tall as its text: the name and **Enabled** on the first line, the permissions and **Needed for: \<labels\>** under them), connected resources, **Used by** and repository reassignment, **Save & reconnect**, and destructive **Disconnect** with confirmation. A connector the organization mounts without resource selection lists no checkboxes and keeps **Connect** / **Save & reconnect** directly available. **Setup** (`src/pages/AccountSetup.tsx`) lists every step of an account that has any (`setup`), whatever its kind, with **⚠ Setup incomplete** and how many are done (**1 of 2 steps done**). Each step has a mark (✓ in a filled circle once done, an empty ring before), its name, **Done** or **To do**, and one line saying what it is for. The first is always signing in to the connector's system, which is to do again only once the sign-in expired; its row then says what to do on the page. The first unfinished step is open, a tap opens or closes any of them, and a step checks nothing while it is closed. A member sees the same steps, and that an owner does the unfinished ones. Once every step is done the section is one line, **✓ Setup complete**, which opens on a tap. When the server waits for a step of a kind this version doesn't know, the section says to update Jive instead of calling setup complete. Each kind of step is one `SetupStep` (`src/accountSetup.ts`) from a module of its own. **Add the passkey** has three gated parts: Step 1 (**Enable Jive as a passkey provider**) blocks Steps 2 and 3 until Jive is enabled as the OS passkey provider — checked natively on Android 14+ / iOS 17+ / macOS 14+ (re-checked automatically on returning from **Open Passkey Settings** and reported to `@jive-sh/server` via `sessions:reportPasskeyProvider`), reactively gated on web via `sessions:passkeyProviders` (hard-blocking at 0 ready devices with no manual bypass and an Android APK link from `/install-links.json` on Android mobile web, then unlocking automatically as soon as a signed-in device reports enabled, showing **Passkey provider ready on \<device\>** and cross-device QR guidance), or confirmed with **I've enabled it** only on older native builds, unsupported OS versions, or servers without `sessions:passkeyProviders` — unlocking Step 2 (validated HTTPS deep link to the provider's 2FA settings + instructions, opened by `src/inAppBrowser`) and Step 3 (**I've added the key**, `connectors:completeSetupStep`, which completes only once the connector's own system accepts the key). On Android a step comes before them, numbering them 2 to 4, because Firefox 143 or newer is the only Android browser whose passkey sheet lists Jive: **Install Firefox** while it is missing, **Update Firefox** below 143 (with **Installed \<version\> · Needs 143+**), **Turn on Firefox** when Android lists no Firefox Custom Tabs service, or **Check Firefox** (**Couldn’t check**) when the phone can't say, each with **Open Play Store**, re-checked on every return to the app; once it reads **✓ Installed**, the 2FA page opens in a Firefox Custom Tab inside the app. A sign-in's approval page (**Open \<connector\>**) opens there too when Firefox is ready, so a sign-in and the passkey added after it share Firefox's session, and in the phone's own browser otherwise. A server older than `jive-abstract-organization` 0.36.0 sends no `status` and one `passkeySetup`: an account then reads **Setup incomplete** until that is verified and **Connected** otherwise, and Step 3 calls `connectors:markPasskeyVerified`. **Add the SSH key** (`_tag: "OrganizationSshKey"`) has three parts: the required key title (`Jive - <org>`), the organization's SSH public key with one-tap copy buttons, a validated HTTPS link to the provider's SSH key page (such as `https://github.com/settings/ssh/new`), and **Verify SSH keys** (`connectors:completeSetupStep`), which succeeds only once the connector verifies the key is registered as both an Authentication Key and a Signing Key. The organization’s server supplies `resourcePermissions` (including `neededFor`) and connected accounts (including `usedBy`) through `connectors:groups` (falling back to legacy `offers` on older organization servers). |
| `/organizations?name=<name>&tab=workflows`, Workflows | The organization's installed workflows, read from its own server (`workflowView:list`), not Jive's: a selector of them, whose list fits the window and scrolls, then, first in the chosen one's section, the workflow's description (its graph's `description`, of the version shown, or today's side by side; none when it has none or only blank text), then its **Version** and its diagram, followed by its **Tasks** (running, waiting, and each end state with tasks) and **Uses** (each declared resource, its binding and its latest recorded outcome, `workflows:requirements`). **Where runs stopped** and **What runs produced** cover every run the server keeps, or name the steps whose older runs it left out because it can't count them all in one read (`workflowView:stepStats`, one query per step), so they are read once when the workflow opens, say what time they were read, and are read again only with **Refresh run figures** (`readOnce`, below); the next launch shows the figures saved on the device, with the time they were read, until the new read lands. While the figures refresh, the time under **Where runs stopped** ends with **· Refreshing…**. Screen readers announce the start of the refresh and the updated time on the website, Android and iOS. One read of a busy workflow can be megabytes, which a live query would pay again on every change. **Package** shows the name, version and repository the organization recorded when registering the workflow. **Version** is **Current**, **Proposed** when the server keeps a proposed version (`proposals:list`; several open **Other proposals**), and on a screen 1000 px or wider **Side by side**. The diagram is `@jive-sh/workflow-platform`'s dashboard, drawn by `src/workflowDiagram/DiagramCanvas.tsx` on the website and in the app with the description at the top. The current version opens with **In progress** for live counts. Choose **Finished** to see where completed tasks went and how long they took. A proposal uses its graph (`proposals:get`, and each sub-workflow's under the same ref), with **NEW**, **REMOVED** and **CHANGED** tags and outlines of their own, so no difference rests on colour. Select a running or waiting count to inspect its tasks. The charts and details appear below the diagram. Tapping a step, outcome, queue, end state or start opens its comments in a column beside the diagram on a wide screen, and on a phone in a sheet at the bottom of the screen, over the page, which stays where it was and can still be used above it. The sheet takes at most 70% of the height and scrolls on its own. In the app its text box stays above the keyboard, and **Back** on Android closes the sheet before it leaves the page (`src/pages/OverPage.tsx`). Each conversation lists its comments live (`workflowComments:list`), an agent's labelled **Agent · <name>** in a square-cornered box, a person's **Member** in a round one, with 👀 while an agent works and **👍 Approve plan** on a plan; **Reply** and **New comment** post (`workflowComments:add`), and typing "@" offers the agents to tag (`clanker`). Each commented element shows a speech bubble with its count. On Android, `WorkflowDiagramDom.tsx` runs the same code in Expo’s own DOM WebView (`useExpoDOMWebView`) and ships with each over-the-air update. The WebView gets at least half the screen’s height so the diagram has room to draw before Expo measures its contents. It takes touches as the website does. The webview keeps no raw session; it asks the app for the locally derived per-organization session token (`jive_org_...`, via `orgSessionTokenFor` in `src/convex`, zero calls to `@jive-sh/server`), and a tap or a sub-workflow comes back to the app as a call. The app also tells the webview whether it is in the background, which a webview can't see, so the diagram reads nothing while it is. **+ Add workflow** lists what a workflow needs, and **Add \<kind\> connector** opens the connectors that provide a missing kind (`src/pages/AddConnector.tsx`). One the organization has installed goes straight to sign-in, without asking npm. Its sign-in first lists the connector’s **Permissions** as **New connection** on the Connectors tab does (`src/pages/ConnectorPermissions.tsx`), with the chosen workflow under **Needed by** and what it needs checked. Unchecking that says what won’t work for the workflow. **Connect** starts once the `connectors:request` warning is shown, and asks for exactly what is checked. The others are the published `jive-connector-<system>` packages whose newest npm release depends on `jive-resource-provider-<kind>`; choosing one installs it first. Each package's npm record is read once while the page is open (`src/connectorPackages.ts`). When npm doesn't answer, the page says which connectors it couldn't check and still offers the rest. |
| `…&workflow=<workflow>&version=<ref>&element=<key>&comment=<id>` | One workflow, one version (`current` when absent, or a proposal's ref). A workflow the organization doesn't install opens too when its server keeps proposals of it: **Not installed in this organization**, no tasks, and its proposal under `main` (its package's main branch) as **Today (main)**, which the other proposals are compared with, and one element's comments open at one comment: the address a comment's "Done in" and an agent's replies link to. Each value is encoded with `encodeURIComponent`; the element is its graph key (`step:judge`). |
| `/organizations?name=<name>&tab=billing`, Billing | For a managed server, **Paid by** (`billing:payer`): Jive, or the account that pays, "(you)" when it is the signed-in account, which also sees **Card**, its saved card from the billing organization's server (✓ Visa •••• 4242, or ⚠ Payment failed), with **Update card**, which opens Stripe's page for changing it; then, from `billing:organization`, **Plan** showing the organization's active tier badge (`✓ Free`, `✓ Pro`, or `✓ Scale`), description, and Convex Deployment Usage Limits sync status; for an owner, **Projected** cost by month end and **This month vs. \<Tier\> limits** showing current UTC month usage against each active limit (`Database I/O`, `Function calls`, `Data egress`, `Query and mutation compute`) with progress bars and colorblind-safe status labels (`⚠ Approaching limit` at 80%, `✕ Limit reached` at 100%) plus **Other Convex usage** and **Prices**. For storage figures with a measurement date (`measuredOn`), the page shows the UTC day under the figure, for example **Measured Dec 30**, in every time zone. **Limits per tier** compares all server-configured tiers (`Free`, `Pro`, `Scale`) with the current tier highlighted. Members see Usage: Owners only while still viewing the active tier and tier limits. Self-hosted and unconfigured organizations note that usage-limit tiers apply only to Jive-managed servers (hosting and server details live in **Settings**). Errors show an actionable explanation with **Retry** instead of a bare generic label. |
| `/organizations?name=<name>&tab=teams`, Teams | Organization members and their team memberships (or owner/member roles on older organization servers), with adding, role/team editing, and removal for owners. Accepts legacy `?tab=users` links. |
| `/organizations?name=<name>&tab=settings`, Settings | **Repository** (`<owner>/<name>`, linked to GitHub), **Convex Hosting** (`Managed` or `Self-hosted`), **Server** URL, **SSH key** (read from `keys:sshPublicKey` on the organization's Convex server with a one-tap **Copy** button and graceful fallback when awaiting first deploy or on older servers), and **Leave organization** (plus **Remove organization** for owners of self-hosted organizations) with inline confirmation. While `awaitingFirstDeploy === true`, **Settings** is the only screen shown and displays an **Awaiting deployment from \<owner\>/\<name\>** banner linking to GitHub Actions until the first deploy finishes. |
| `/organizations/new` | **+ New**: 3-step repo-backed organization creation using `@jive-sh/server`'s `pendingGitHostConnections:*` and `organizations:create`. Step 1 connects a `git-host` account (reusing an existing unattached pending connection or running the shared connector sign-in flow with `Copy code`, `Open GitHub`, and polling). **Connect GitHub** first lists the **Permissions** as **New connection** on the Connectors tab does (`src/pages/ConnectorPermissions.tsx`), with what creating an organization needs checked and named under **Needed by**. The sign-in starts only on a second press, once the `pendingGitHostConnections:request` warning is shown, and asks for exactly what is checked. While something needed is unchecked, the page says so and the sign-in can’t start. A server that doesn’t send `permissions` and `neededFor` in `pendingGitHostConnections:options`, or has no `pendingGitHostConnections:request`, takes no choice: the sign-in then starts at once and lists nothing. Step 2 lists writable (`canPush: true`) repositories with search and visibility tags. While `pendingGitHostConnections:listRepositoriesPage` answers a `nextCursor`, the list ends with **Load more repositories**, which adds the next page; the search covers only the loaded repositories, so an empty result says that more can be loaded. A page that fails keeps the loaded ones and offers **Retry**. A server without that function gives its one list (`pendingGitHostConnections:listRepositories`), with nothing more to load. In production a missing function answers only `Server Error`, so any such error on the first page asks for the one list. Step 3 configures **Name** (auto-suggested from `<owner>-<repo>`, editable) and **Convex Hosting** (**Managed** or **Self-hosted** with server address and masked admin key), commits the starter organization package, and opens the new organization's **Settings** screen showing **Awaiting deployment from \<owner\>/\<name\>**. Once billing details are required (`billing:mine`), Managed shows **Billing** for an account other than a platform admin: ⚠ No card with **Add card**, ⚠ Payment failed with **Update card**, or ✓ and the saved card; Create stays disabled until Jive's server records a saved card. On pre-`0.74.0` servers without `pendingGitHostConnections:*`, falls back directly to the Name + **Convex Hosting** form. |
| Every page | Drawn with [Tamagui](https://tamagui.dev) 3 in the chosen theme: `tamagui.config.ts` makes Tamagui's light and dark themes with the app's palettes over them (`src/theme/palettes.ts` holds every colour), `src/theme` puts `TamaguiProvider` at the root with the theme the Appearance choice names, and `src/theme/components.tsx` holds the Tamagui components the pages are built from, scrolling, and ending with the version line: this package's version on the website; in the app `<version> · <what the update check is doing>` (`src/runningVersion`, `src/appUpdate`). It says Up to date only when the update server had nothing newer for this build; Update failed when the newest version already failed to start here, Update refused when this build refuses what the server sent, and Rollback ready when the server sends the build back to its APK's own code. |
| `/` on the website, anyone | **The Jive app**: on a computer, a QR code for the Android app's install page; on an Android phone, an "Install the Jive app" link to it. The link comes from `/install-links.json`, which every deploy writes from the newest EAS build of the production profile (jive-abstract-app-expo's install links), so it is never in this code. |
| `/` on the website, signed in | Also **Add a phone**: asks for one of the account's passkeys and shows the link it opens (`keychain:openPhoneLink`) as a QR code. |
| `/add-phone?request=<id>&claim=<secret>` | In the app, opened by scanning that QR code: claims the session, creates a passkey on the phone for the account, then opens Sessions. The Session admin switch can be used there. On the website it reads Phones only. |

The app and website call `sessions:renew` on signed-in launch and when returning to the foreground. Visible reads
and user input share a five-minute limit between attempts. The app does not call this mutation from routine
polls or notification handlers. Authenticated device check-ins also renew the session on the server. The returned expiry is stored for the current token. A null reply clears that session and opens sign-in.

Returning to Jive leaves the open page on screen while the session is checked behind it. The page is replaced only when the
session has ended or another account signs in. After Android ends the app in the background, or an update restarts it, the
app reopens the last page with the data it last showed, then takes the servers' answers as they arrive.

The session token is sent as the `sessionToken` argument of each `@jive-sh/server` call. For organization servers, the
app derives a domain-separated per-organization session token (`jive_org_...`, two-stage HMAC-SHA256 in
`src/convex/orgSessionToken.ts`) locally from the session token and passes it in each organization query/mutation/action
argument. When `@jive-sh/server` revokes the session in the organization's `syncedSessions` table, the organization
stops serving its subscriptions.

Reads and changes of the stored session are made one after another (`src/sessionState.ts`), so a late reply for an earlier
session never touches a newer one. A storage call that takes longer than 5 seconds fails, as does every request waiting
behind it, and the page that asked says so (`src/storageQueue.ts`). A late read is given up, and trying again asks the
storage again. A late write may still happen, so until it settles every request that needs the session fails at once and
no update restarts the app. A write that never settles is over only once the app's process ends.

When a session ends, here or on the server, its token is deleted first, so nothing else that can't be deleted keeps anyone
signed in. Then go the saved page, the saved answers, the session's expiry and the native passkey data. A deletion that
fails is tried three times. If something may still be left, the app says **Couldn’t finish signing out** with **Retry**
in place of the sign-in page, and tries again on Retry, on each return to the front and at the next start. No other
session is stored before all of it is gone (`CleanupUnfinished`). A token that can't be deleted reads **Couldn’t sign
out**, and the rest is deleted all the same. Being signed out is itself the record that a cleanup may be owed: every
start without a token does it again.

Two limits remain. The installed native passkey module doesn't report a deletion that the phone accepts and then fails to
write, so the app can't say so either. A browser that starts blocking storage while Jive is open lets the page neither
read the token nor delete it. Signing out then fails and says to close the tab, which deletes it. After a reload in such a
browser the page can't know that anything was kept.

`src/` holds only React Native code; the web
build is react-native-web. What differs by platform is one interface per concern, with `index.web.ts` for the website
and `index.ts` for the app, which Metro picks by platform:

| Module | Website | App |
| --- | --- | --- |
| `src/device` | Session token and expiry in `sessionStorage`; passkeys through `@simplewebauthn/browser` | Session token and expiry in the platform keystore (`expo-secure-store`); passkeys through `react-native-passkeys` (Credential Manager on Android) |
| `src/phoneApproval` | Not supported | Notification permission, the `sign-in-requests` channel, the Expo push token registered with `approvalDevices:enable` |
| `src/signInRequestLink` | The page's URL | App Links and the last notification tap |
| `src/thisDevice` | "This browser" | The phone's model (`expo-device`) |
| `src/randomUuid` | The browser's `crypto.randomUUID` | Expo's native random UUIDs |
| `src/clipboard` | The browser's clipboard | React Native's own clipboard, whose native half the installed APK carries |
| `src/preferenceStorage` | Preferences an old version kept in `localStorage`, moved to the account once | The same, from the platform keystore |
| `src/convex/liveData/deviceStore` | Saved answers in `sessionStorage`, beside the session token: one tab's, gone with it, and readable by any script on jive.sh in that tab | Saved answers as files in the app's private cache folder, which no other app reads, Android's backup leaves out and Android may empty |
| `src/deviceCheckIn` | A browser: its name and system, and a secret of its own in `localStorage` | A phone: its model, a secret of its own in the platform keystore, and its push token when it may already notify |
| `src/place` | The page's address (`/`, `/keychain`, `/preferences`, `/organizations`, `/organizations?name=<name>`, `/organizations?name=<name>&tab=workflows`, with `&workflow=`, `&version=`, `&element=` and `&comment=` for an open workflow, `/organizations/new`), pushed when a tab, an organization, a workflow, a version or an element is chosen | The app saves the account's page path in `expo-secure-store` on navigation and clears it when the session ends or changes. It skips sign-in and phone approval requests. With no valid saved page, it opens Sessions. |
| `src/appUpdate` | Nothing to do: the website runs what it was served | On launch and each return to the front: checks for a newer version and downloads it. It restarts into a downloaded version by itself, once per update, only as someone returns after at least 5 minutes away (`LONG_ABSENCE_MS`), a second after the app is at the front and before it checks again, and never while a sign-in request, a passkey prompt or a form with text is open (`useHoldRestart`, `withoutRestart`). Otherwise the version waits, also once that is closed, for the next such return or the next fresh start of the app, where expo-updates runs it. The version line says what it is doing (**Update ready** while a version waits), and each finished check is reported in the device's check-in. One updater runs for as long as the app's code does, whatever is drawn: Android can close the app's activity and draw the app anew over the same running code, and an absence still counts from when the app left the front. A passkey prompt that Android removed without an answer holds nothing: `src/device` counts it as closed 5 seconds after the app is back at the front |
| `src/appBuildUpdate` | Nothing to do | On launch and each return to the front: reads `https://jive.sh/install-links.json`, and when the build it names runs a newer runtime than the installed APK, so no over-the-air update can reach it, every page is replaced by **Please update the app** and one button, **Download the update** (`src/pages/UpdateRequiredPage.tsx`). The app hands that build's APK to the browser with `Linking.openURL` once by itself (the device's check-in then reports `newBuildFetched`) and again on each tap; the browser downloads it and opens its download page, where installing it is one tap. When the browser can't be handed it, the page says so under the button. An install-links file that names no newer build, or doesn't decode, shows the app; one that can't be read leaves the screen as it was |
| `src/runningVersion` | This package's version | This package's version, the runtime version and channel, and the running update's id and publish time (`expo-updates`) |
| `src/siteHeader` | Jive's header above every page: the mark (`jiveMark.ts`) and "Jive" link to the homepage in the theme's text colour | None: Android shows the mark as the app's icon |
| `src/passkeyProvider` | No-op (`index.web.ts`) | Native OS Passkey Provider bridge (`modules/passkey-provider`) syncing the derived organization master key, the organizations the account owns, and their passkey identities (`keys:listPasskeys`) into shared native storage and `ASCredentialIdentityStore`, checking OS enablement (`isProviderEnabled`), reporting live `passkeyProviderEnabled` readiness to `@jive-sh/server` (`sessions:reportPasskeyProvider`), opening OS passkey settings (`openProviderSettings`), and clearing all shared storage on sign-out |
| `src/inAppBrowser` | An outside page opens in a new tab, as `Linking.openURL` opens it | An outside page opens inside the app (`expo-web-browser`): on Android only in Firefox 143+ (`org.mozilla.firefox`, read with `modules/installed-app-version` and listed in `servicePackages` by `getCustomTabsSupportingBrowsersAsync` as exposing a Custom Tabs service, which stays listed even when another browser is the default), as a Custom Tab over the app in its own task (`browserPackage`, `createTask: false`); otherwise it opens nothing and says whether Firefox is missing, too old, turned off or couldn't be checked. On iOS, Safari's view (`SFSafariViewController`), since iOS lets an app open no other browser inside it |

## OS Passkey Provider (iOS 17+, macOS 14+, Android 14+)

`@jive-sh/app` includes a native OS Passkey Provider configured by `./plugins/withPasskeyProvider` and backed by the
local Expo module `modules/passkey-provider` so organization passkeys appear natively as **Jive (\<org\>)** in system
passkey sheets across mobile browsers, desktop Mac browsers, and apps.

- **Shared passkey storage.** On sign-in, `src/sessionState.ts` derives `orgMasterKey` from the account session with
  HMAC-SHA256 and sends only that key to the native provider as unpadded base64url.
  `src/passkeyProvider/usePasskeyProviderSync.ts` refreshes the key and syncs the
  organizations the account owns (`organizations:list`, and the account's role in each from
  `organizationMemberships:list`) and their registered passkeys (`keys:listPasskeys`), since only an owner may create or
  sign with one. It does so when the app opens, when the account's organizations change and each time the app comes to
  the front, so a passkey made on another device is there once Jive has been opened on this one. An organization that
  can't be read then keeps what this run of the app last read of it. On sign-out
  (`endSession` / `forgetCachesIfSignedOut`), the shared key, cached organizations, cached passkeys, and
  `ASCredentialIdentityStore` entries are cleared. A native write for a session is over before the session can end or be
  replaced, so a slow one never outlives it. The app marks in `expo-secure-store` that a session here filled the store
  (`jive.passkeyProvider.held`) until it is emptied. Android's backup copies the native store to a new phone, where it
  can't be opened or emptied, but not that mark, so only a store that a session on this phone filled can hold up signing in.
  - **iOS 17+ / macOS 14+:** `orgMasterKey` is stored in the shared Data Protection Keychain
    (`kSecUseDataProtectionKeychain`, access group `$(AppIdentifierPrefix)group.sh.jive.app`), while non-secret
    metadata (cached organizations and passkeys) lives in `UserDefaults(suiteName: "group.sh.jive.app")`.
    Registered passkeys are synced to `ASCredentialIdentityStore` as `ASPasskeyCredentialIdentity` entries.
  - **Android 14+:** `orgMasterKey`, cached organizations, and cached passkeys are stored in Android
    Keystore-backed `EncryptedSharedPreferences` (`AES256_GCM` master key) shared inside `sh.jive.app`.
- **iOS 17+ & macOS 14+ AutoFill Credential Provider Extension (`plugins/passkeyProvider/ios/`):**
  - The Expo config plugin adds the `JiveCredentialProvider` app extension target
    (`sh.jive.app.JiveCredentialProvider`, `NSExtensionPointIdentifier = com.apple.authentication-services-credential-provider-ui`,
    `ProvidesPasskeys = YES`, `ProvidesPasswords = NO`, `ShowsConfigurationUI = YES`, `SUPPORTS_MACCATALYST = YES`,
    iOS 17.0+ / macOS 14.0+).
  - `CredentialProviderViewController` implements `provideCredentialWithoutUserInteraction(for:)`,
    `prepareInterface(forPasskeyRegistration:)`, `prepareInterfaceToProvideCredential(for:)`,
    `prepareCredentialList(for:requestParameters:)`, and `prepareInterfaceForExtensionConfiguration()`.
  - Each ceremony uses CryptoKit to derive the selected organization's session token from `orgMasterKey`. It passes
    that token as `sessionToken` to the organization's Convex server (`keys:createPasskey` or
    `keys:signPasskeyAssertion` with `$bytes` encoding), converts the 64-byte raw ECDSA `r||s` assertion signature to
    ASN.1 DER required by `ASPasskeyAssertionCredential`, and returns `ASPasskeyRegistrationCredential` or
    `ASPasskeyAssertionCredential`.
  - `JivePasskeyOffers.swift` decides what is offered and signed with, as `PasskeyRequests.kt` does on Android, and
    enforces WebAuthn `userVerification` across silent QuickType and interactive passkey flows using
    `LAContext.evaluatePolicy(.deviceOwnerAuthentication, ...)` (Face ID, Touch ID, Optic ID, or device passcode / Mac
    password; fresh context per request with zero reuse duration), paired with `NSFaceIDUsageDescription` in the
    extension and app `Info.plist`. Silent requests that need verification escalate via
    `ASExtensionError.userInteractionRequired`; devices without a passcode refuse `"required"` requests
    (`ASExtensionError.failed`) and answer `"preferred"` / `"discouraged"` requests with the `UV` bit (`0x04`) cleared.
    The `UV` bit is set only after local authentication succeeds for that request, and cancelling or failing aborts with
    zero passkey creation or signing.
- **Android 14+ Credential Provider Service (`modules/passkey-provider/android/`):**
  - The Expo config plugin wires `sh.jive.passkeyprovider.JiveCredentialProviderService`
    (`android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE`, `android.service.credentials.CredentialProviderService`
    intent filter, `res/xml/jive_credential_provider.xml` declaring `androidx.credentials.TYPE_PUBLIC_KEY_CREDENTIAL`)
    and `sh.jive.passkeyprovider.JivePasskeyActivity` into `AndroidManifest.xml`.
  - Handles `onBeginCreateCredentialRequest` and `onBeginGetCredentialRequest`, offers **Jive (\<org\>)** entries in
    the Android Credential Manager sheet, derives the selected organization's session token with `HmacSHA256`, passes it as
    `sessionToken` to `keys:createPasskey` or `keys:signPasskeyAssertion`, converts raw `r||s` to ASN.1 DER, and
    returns W3C WebAuthn JSON via `CreatePublicKeyCredentialResponse` / `GetCredentialResponse(PublicKeyCredential)`.
  - `PasskeyRequests.kt` decides which passkeys a request may use: synced ones for the request's site, listed in its
    `allowCredentials` when it lists any, of an organization the account owns. The sheet offers those and nothing else,
    and `PasskeyCeremony.kt` checks the same again before it signs. Jive never offers a passkey it hasn't synced: one made
    on another device appears after Jive has been opened on this one.
  - `JivePasskeyActivity.kt` opens Android's own prompt (fingerprint or face, or the screen lock) before it asks any server
    to make a passkey or sign with one, as the website's `userVerification` says (`UserVerification.kt`): "required",
    "preferred" and no value prompt, "discouraged" doesn't. Without a screen lock, "required" is refused (`ConstraintError`
    for a new passkey, `NotAllowedError` for signing in) and the others go on without it. The website is told the person was
    verified only after the prompt succeeded for that request. A prompt that is cancelled, times out, or is still open when
    the phone is locked or left cancels the request, and nothing is made or signed.
  - `RequestCaller.kt` decides who is asking. A website's name is taken only from a browser on `TRUSTED_BROWSERS`, by its
    vendor's published certificate; any other app that names a website is refused, and one that names none is known by its
    own certificate. Another browser works with Jive once it is on that list.
- **OS enablement check & settings deep link (`isProviderEnabled` / `openProviderSettings`, native runtime `0.11.0+`):**
  - **Android 14+ (API 34+):** `JivePasskeyProviderModule` checks `CredentialManager.isEnabledCredentialProviderService`
    for `JiveCredentialProviderService` and launches `Settings.ACTION_CREDENTIAL_PROVIDER` (`package:sh.jive.app`),
    falling back to `Settings.ACTION_SETTINGS` if unavailable.
  - **iOS 17+ / macOS 14+:** `JivePasskeyProviderModule` checks `ASCredentialIdentityStore.shared.state().isEnabled`
    and opens the system's AutoFill provider settings with `ASSettingsHelper.openCredentialProviderAppSettings()` (iOS,
    iPadOS and Mac Catalyst 17.0, macOS 14.0). When they don't open, the page says where the setting is and opens nothing
    else, since Jive's own page in Settings is not where a provider is turned on.
  - **iOS 16.4 to 16.x:** no app but Apple's can provide passkeys, so the module answers `supported: false`, keeps no
    organization key, and the step says that the device doesn't support it. `JivePasskeyProvider.podspec` asks for iOS 16.4, the app's own minimum (Expo's
    default), because Expo leaves a pod that asks for a newer iOS out of the app.
  - Opening the settings never counts as turning Jive on. `ConnectorPasskeySetup` re-checks enablement automatically on
    app foreground (`onForeground`) and keeps the connector's 2FA deep link and verification button gated until Step 1
    passes.
- **Session readiness reporting & reactive web Step 1 gate (`0.75.0+` OTA on runtime `0.11.0+`):**
  - On native runtimes with `isProviderEnabled` (`0.11.0+`), `src/passkeyProvider/reporter.ts` reports `"enabled"` (`true`)
    or `"disabled"` (`false`) via `sessions:reportPasskeyProvider` on sign-in (`keepSession`), mount, foreground return
    (`usePasskeyProviderSync`), and `ConnectorPasskeySetup` re-checks (`"unavailable"` and `"unsupported-os"` are skipped).
    Identical consecutive `(sessionToken, enabled)` reports are deduplicated, reset on session change or sign-out
    (`onSessionChanged`), and transient errors are swallowed cleanly so startup and older runtimes (`0.10.0`, `0.9.0`) are
    never affected.
  - On web (`jive.sh`), `ConnectorPasskeySetup` subscribes reactively to `sessions:passkeyProviders({ sessionToken })`.
    At 0 ready devices, Step 1 hard-blocks Steps 2 and 3 with no manual bypass; as soon as a signed-in device reports
    enabled, Step 1 turns green (**✓ Enabled**, **Passkey provider ready on \<device\>**) and unlocks Step 2 (with a note
    for direct selection or cross-device **"Use a phone or tablet"** QR) and Step 3 automatically.

### Signing & EAS Provisioning Requirements

Because the OS Passkey Provider adds native code (`modules/passkey-provider`, the iOS/macOS AutoFill extension target,
and the Android `CredentialProviderService`), it first shipped in native runtime `0.10.0` (`expo.version` in `app.json`)
and added native OS enablement checks and settings intents (`isProviderEnabled` / `openProviderSettings`) in native
runtime `0.11.0`. On older runtimes (`0.10.0`, `0.9.0`, and earlier), the JS bridge detects missing native methods and
degrades cleanly without crashing over-the-air updates.

- **Android (EAS Build):** Built automatically by the `Production` deploy when `expo.version` bumps (e.g. `0.10.0` →
  `0.11.0`; no extra Play Console or EAS provisioning records beyond the existing `sh.jive.app` keystore). Before
  publishing `/install-links.json`, `jive-abstract-app-expo` verifies the new APK upgrades the live APK in place on an
  Android 35 emulator. Users enable **Jive** under **Settings → Passwords, passkeys & accounts** on Android 14+.
- **iOS / macOS (Apple Developer Portal & EAS Build):**
  1. Link an Apple Developer Program membership to the `jive-sh/jive-sh` EAS project and add `"ios"` to
     `jive["app-expo"].native.platforms` in `package.json` when ready to build iOS (note that `"distribution": "internal"`
     produces ad hoc iOS builds for registered UDIDs; TestFlight requires `"distribution": "store"` plus App Store
     Connect submission, and `jive-abstract-app-expo` does not yet automate macOS Catalyst distribution).
  2. Register App Group **`group.sh.jive.app`** in Apple Developer Portal (**Certificates, Identifiers & Profiles →
     Identifiers → App Groups**).
  3. Enable the **App Groups** capability (`group.sh.jive.app`) and **AutoFill Credential Provider** capability
     (`com.apple.developer.authentication-services.autofill-credential-provider`) on both App IDs:
     - Main app: **`sh.jive.app`**
     - Extension: **`sh.jive.app.JiveCredentialProvider`**
  4. Ensure EAS Build generates/holds provisioning profiles for both `sh.jive.app` and
     `sh.jive.app.JiveCredentialProvider` (the plugin declares `com.apple.developer.authentication-services.autofill-credential-provider`,
     `com.apple.security.application-groups`, and `keychain-access-groups` on the main app and in
     `extra.eas.build.experimental.ios.appExtensions` so `eas build --platform ios` can sync capabilities and provision
     both profiles automatically once the Apple team is linked).
  5. For native macOS 14+ / Mac Catalyst distribution, enable **Mac Catalyst** on both App IDs in Apple Developer
     Portal and sign with a Mac / Developer ID or Mac App Store provisioning profile carrying the same App Group.

## The mark

Jive's mark is the letters j and i joined over their tops by one line of a workflow: a decision diamond over the j
and an end state, a ring around a dot, over the i. It is one colour, so nothing rests on colour. `src/siteHeader/jiveMark.ts` draws it, the website's header
draws it from there, and the images below were rendered from the same drawing:

| File | Where it shows |
| --- | --- |
| `assets/icon.png` | The launcher icon on Androids without adaptive icons: the light mark on #111111 |
| `assets/adaptive-icon-foreground.png`, `assets/adaptive-icon-monochrome.png` | The adaptive icon over #111111, and the single-colour layer Android tints for themed icons. The mark is drawn at 0.478 of the 108 dp canvas, centred on its bounding box, so no point of it is more than 30 dp from the centre: inside Android's 66 dp safe zone, with the same margin as T3 Code's icon, so circle, squircle and rounded-square masks never cut it |
| `assets/splash-light.png`, `assets/splash-dark.png` | The splash (`expo-splash-screen`), on the light (#ffffff) or dark (#121212) background |
| `public/favicon.ico` | The website's favicon at 16, 32 and 48 px, drawn with heavier strokes so it stays readable at 16 px |

The icon and splash are native, so changing them takes a new runtime version (`expo.version` in `app.json`).

## Workflow activity

Open **Organizations › Workflows** and choose an installed workflow. The website and Android app use the same activity
diagram. The organization’s server supplies the registered graph through `workflowView:workflow`, the tasks waiting and
running now through `workflowView:activityNow`, and the figures of finished tasks through `workflowView:activityFinished`.
Proposals and public reviews use their own graphs without live task data.

**In progress** opens first. The header shows how many tasks are waiting and running across the workflow.
Each named input or outcome leads to a queue or an end state. The waiting count sits at the top right of
each queue label and includes retries. Steps show running counts. Select any count, including zero, to
inspect its task list.

**Finished** shows tasks that finished the workflow in the last **1h**, **24h** or **7d**. Each queue, step and
end state shows how many of those tasks reached it and their share of the total. Repeat visits count once.
A dash means no tasks finished. **Unavailable** means the server lacks the history needed to calculate a share, or that
it couldn’t be read. **Reading finished tasks…** shows until the first figures arrive.

Only **Finished** shows metrics. Choose **Average**, **p50**, **p90** or **p99** for **Time**, **Usage** or **CPU**.
The upper-right label shows how many finished tasks ran through the step and their percentage on the first
line, with the selected metric below. The measurements include earlier work on those tasks, even when it
began before the selected period. **Time** also shows waiting time at each queue. **Usage** separates charges
by model and identifies the subscription and quota window for percentages. Switching views keeps your selections.

While the page can be seen, its **In progress** counts change as soon as a task starts, waits or ends. The **Running** and
**Waiting** times count from when each answer arrives and move on every 30 seconds without asking the server, so they
read up to 30 seconds low and never high. This follows `activityNow`, which reads no history, and is asked again every
five minutes. A worker’s reading goes at its own deadline, which the server sends with it, also while the next answer is
still awaited or as a hidden page is seen again. If it was of the model new tasks use, none is shown as in use until the
server says which one is.

The figures in **Finished** take a read of the week’s whole history, so they are read once when **Finished** opens and
again at each five-minute mark while it shows, never followed. A task that finishes appears in them up to five minutes
later. Each **1h**, **24h** and **7d** period ends at the next mark, so a finished task leaves a period up to five minutes
early. A read that fails takes the old figures away and is tried again at the next mark. One asked for while the server is
out of reach waits for it.

A page in a hidden browser tab, or in the app while it is in the background, reads nothing, and reads the current figures
once when it is seen again. In the app, any state but the background counts as seen, so a call banner or Control Centre
over it doesn't empty the diagram.

An organization on `@jive-sh/workflow-platform` before 8.3.0 has neither read. There the page follows
`workflowView:activityRuntime`, one answer with both, which reads the whole history again on each change and every five
minutes, and shows each finish at once. In production Convex answers a function that is missing and one that broke with
the same `Server Error`, so either one on `activityNow` makes the page follow the older read until `activityNow` answers.

Follow an outcome from the bottom of a step to the matching label on its path. Select either label to open
the same comments. Existing discussions about a decision remain on the question inside the step.
Where paths meet, each line connects to its own peak on a merge symbol. One line leads out to the shared
destination. A rightward curve marks a crossing where paths stay separate. Hover over a line or focus an
outcome with the keyboard to trace the route.

For workflows that declare model groups, **Model groups** below the diagram lists the models in preference
order. **Step assignments** shows each step’s group and the active choice for new tasks. Both sections are
read-only. On each task, the first choice sits at the top left with smaller fallback icons below it.
Hover over, focus or tap the stack to highlight the group and see its models, connectors and remaining
allowance by subscription window in one table. Press **Escape** to dismiss it. Two accounts offering the same model have
separate icons. Only the current installed version receives authorized connector names, allowances and active
choices from the organization. Proposals and public reviews use the published definitions alone.

Drag anywhere inside the diagram, including empty space, to pan past any edge. The dotted background moves with
the graph. With the diagram in focus, use the arrow keys to pan. Pinch, turn the mouse wheel or use **Zoom in**
and **Zoom out** to change the scale from 20% to 400%. Select the filled circle to center the next start or the
ringed circle to center the next end in the visible canvas. Each button cycles through its own symbols at the
current zoom. Select the percentage or press **Home** or **0** to return to the start
at 100%. Drag beside the diagram to scroll the page. In **Side by side**, dragging moves both diagrams.
Zoom, start and end navigation, and reset affect only the diagram you use.

Open **Key** to read the symbols over the canvas while the diagram stays in place. The key scrolls independently.
Choose **Expand workflow** to fill the space between the system bars. Keep working at the same zoom with the same
path highlighted. Comments open over the lower part of the diagram, and a sub-workflow shows its path and
**Back to** the workflow it belongs to along the bottom. **Escape** in a browser or **Back** on Android closes
the comments, key, tooltip or task list that is open. Only **Exit fullscreen** at the top right returns to the page.
Text you typed and didn’t send stays in the comment box when you expand the workflow or exit.

Select a step to see its access details and, on an installed workflow, its runs and transcript names below the diagram.
On a phone, close the comments sheet to read those details. For a step that opens a sub-workflow, select its comment
bubble to inspect the step itself.

## How a comment on a workflow is answered

```mermaid
sequenceDiagram
  participant App as Jive app (website)
  participant Org as Organization's server
  participant Flow as Comment-answering workflow
  participant Agent as Agent (clanker)
  App->>Org: workflowComments:add { workflow, version, element, conversation?, text }
  Note over Org: stores the comment and creates the commentAnswering task in one transaction
  Org-->>App: { comment }; workflowComments:list updates live
  Flow->>Org: take: the task { source: "workflow-diagram", comment, event }
  Flow->>Org: commentGet: the comment, its thread and its version's graph
  Flow->>Flow: decides it is for the agent
  Flow->>Org: commentReact 👀 (seen)
  Flow->>Agent: answer it, or write a plan
  Agent-->>Flow: the reply, or a plan
  Flow->>Org: commentReply { thread, text "🤖: …", key }: stored once by its key
  Org-->>App: workflowComments:list shows the reply and drops 👀
  App->>Org: "yes" or 👍 on a plan (workflowComments:add or react)
  Org->>Flow: a new task for the approval
  Flow->>Agent: do the work
  Flow->>Org: commentEdit: "Plan is approved, working on it…" becomes "Done in …"
```

The workflow, its steps and its own diagram are [`jive-agentic-workflow-comment-answering`](https://www.npmjs.com/package/jive-agentic-workflow-comment-answering)'s; the comment records and their functions are [jive-abstract-organization](https://github.com/jive-sh/jive-abstract-organization)'s.

## What a failure reads

Every Convex failure is classified at the `src/convex/` boundary into a typed Effect error (`src/convex/errors.ts`:
`NoSession`, `AccessTokenRefused`, `AccessTokenUnreachable`, `ConnectionLost`, `ConvexRefusal`, `ConvexNetworkError`,
`ConvexServerFault`). `src/problem.ts` translates those typed Effect errors, server refusals, and app-originated
`Problem` failures into plain human prose stating what failed, why it failed, and the concrete recovery action—and
nothing at all when the person closed the passkey prompt or the session ended. No page shows a bare `"Failed"`, a raw
error message, a stack trace, a Convex request ID, or a server code identifier.

## Reading and calling Convex

Only `src/convex` imports Convex, for Jive's own server and for organizations' servers. A test fails when any other file in
`src` does. The native passkey provider (`modules/passkey-provider`, `plugins/passkeyProvider`) runs outside the app's
JavaScript and has a small client of its own.

A component reads with `useLiveQuery` or `useOrganizationQuery` (`src/liveQueries.ts`): a query and its arguments,
answered with one of four cases.

| Case | When |
| --- | --- |
| `Loading` | No answer has ever arrived |
| `Live` | The server's current answer |
| `Saved` | The last answer, from an earlier launch or connection, until the server answers again |
| `Failed` | The server answered with an error, or can't be reached and no answer was saved |

Each query and its arguments has one subscription and one copy, however many components read it. The copy outlives them.
The subscription ends five minutes after the last one leaves (`SubscriptionLinger`). Copies are saved on the device under
the account, the server, the query and its arguments, without the session token. They are deleted when the session ends or
another account signs in. An organization's are deleted when its server refuses the account access, or when a
live `organizations:list` no longer names it. A server refusal (`ConvexRefusal`) deletes that query's copy, whereas a
transient outage (`ConvexNetworkError`, `AccessTokenUnreachable`, `ConnectionLost`, `CallUnanswered`, or backend
`ConvexServerFault` `Server Error`) keeps the saved copy on screen and on disk so the app can recover cleanly across reloads.
An organization's copies that can't be deleted are never shown again: they are listed beside the account they belong to, and
the next launch deletes them before it shows anything. Until then nothing new is saved for that organization.

`{ cache: false }` keeps an answer only while a component shows it and never saves it. Sign-in requests, a device's
login history, billing status and cards, and a new credential's warning use it.

`readOnce` reads a query once while a component shows it instead of following it, for an answer too large to read again on
every change, and again when the component mounts anew or asks. Its copy is kept and saved like a live query's, and each
saved copy records when it was saved, so the next launch shows a read-once answer with the time it was read until the new
read lands. A copy saved before 0.92.7 has no time; a live query still shows it, a read once doesn't.

A saved copy names the shape of its query's answer. One of another shape is deleted instead of shown. After you add a query
or change what one answers, run `UPDATE_SHAPES=1 bun test src/convex` to write `src/convex/liveData/resultShapes.json`.

The app derives a session token locally each time it connects to an organization's server. Only the billing connection
uses a short-lived credential from `billing:accessToken` and renews it while open. A mutation there waits 30 seconds for its
answer and an action 35 minutes, longer than Convex lets one run (`CONNECTION_ANSWER_LIMITS` in `src/convex/answerLimits.ts`):
adding a package waits for the organization's pipeline. After that, or when the connection ended before the answer, the call
fails with `CallUnanswered`, described below. Giving up also replaces the connection, since Convex's client would otherwise
still send the call once it is back online. `ConnectionLost` means that the connection ended before the call was made.

One-time calls to Jive's own server go over HTTP, where Android sets no limit, so `src/fetchWithin.ts` cancels one whose
whole answer hasn't arrived in time: 30 seconds for a query or a mutation and 5 minutes for an action or a device check-in,
from what Convex allows itself (`src/convex/answerLimits.ts`). The call fails with `CallUnanswered`, which never ends the
session. A mutation or an action may still have happened, so its message says that and what to do next.
After you add a call that changes nothing a person would look for, add it to `ONLY_ASKS` there.

The live connection to Jive's own server carries only queries, since Convex's client would keep an unanswered mutation and
send it once it is back online.

Four calls can be sent again without looking first, also after a connection that failed:

- **Creating an account** (`src/signUp.ts`). The challenge and the new passkey's response are kept in memory, never stored
  or logged, and **Create an account** sends them again instead of making a second passkey. They are dropped when the server
  accepts or refuses them, when a session opens or ends here, and 5 minutes after the passkey was asked for, when the server
  stops taking them. So that there is time left to try again, this action is given up after 30 seconds. No update restarts
  the app while they are kept. When the server had the sign-up already, the page says to sign in with that passkey.
- **A feedback post or comment** (`src/pages/FeedbackComposer.tsx`). Each draft has an id, sent as `attemptId`, by which the
  server posts it once. The server remembers an id for an hour. A changed text or package gets another id, and so does the
  next draft.
- **A preference** (`src/accountPreferences.ts`). Saving the same choice twice changes nothing. The choice is shown over the
  server's answer and never kept in its saved copy. A session makes one save at a time, and what is chosen meanwhile goes
  together in the next, each with 30 seconds of its own. What still waits when the session ends is never sent.

A server checks membership on each read, so a copy never stands in for a check.

## End-to-end test

`bun run test:e2e` runs every browser test, each `e2e/*.e2e.ts`. The sign-in test (`e2e/signIn.e2e.ts`) drives the web export the deploy uploads (`dist/web/Production`, or `dist/web/Preview` in a pull request, written by
`jive:cicd:build`) in headless Chromium with Chrome's virtual passkey authenticator, against `@jive-sh/server` on an
anonymous local Convex backend. The server is cloned into the gitignored `.e2e/` at the commit the installed
`@jive-sh/server-client` was generated from (its `deployment.sourceCommitSha`), and the page's calls to the client's
`convexUrl` are answered by the local backend, so the bundle runs unchanged. It creates an account on `/login`, lands on
Sessions, lists the new passkey on Keychain and approves a program's sign-in request that ends on `/`.
Its check-in is answered by the local backend too, so nothing reaches production.
Then it opens requests the way `jive-daemon` does, signed with a test machine key at the backend's
`POST /sign-in-requests`, and checks each field: the programs, the machine with its key name, ⚠ Not trusted, the place (from a fake location service the local server is pointed at) and the address;
approving unticked leaves the machine untrusted, and ticking Trust this machine with a new name makes the next request
show that name, ✓ Trusted machine and no box. Sessions then lists that machine with its key name, trust and
history, and Untrust, Trust and Rename change it and its next request; this browser's row has the name it checked in with,
keeps its new one through signing out and in, and a sign-out the server doesn't hear of keeps the session; Keychain
renames a passkey and refuses a second on this device; Preferences changes how every tab looks, at once and
after a reload, with every name drawn whole at 360 pixels;
the selector under Organizations drops a list with an organization seeded on the local backend, and choosing it opens its page, with
its repositories, at its own address; Billing names a managed and a self-hosted server's hosting, and shows a month's
figures (answered in the browser, `e2e/support/usage.ts`); each of an organization's tabs has its own address, choosing
another organization keeps the open one and + New has none; a passkey prompt the person closes shows nothing; + New creates a self-hosted organization and opens its page; Appearance's System follows the browser's
emulated light or dark setting, Light and Dark override it and the choice survives a reload; and every page ends with
the version line. It saves what the page looked like at each of those steps to
`.e2e/screenshots/`. On a laptop run it with `HOME` set to a scratch folder (`.e2e-home` is gitignored).

The layout test (`e2e/layout.e2e.ts`) opens every page of the walk in `e2e/support/pages.ts`, the dropped lists of
organizations and of workflows included, at 360×560, 412×480, 740×340 and 1280×720, in light and dark. It fails when a
person couldn't scroll to a text or a control, or when something covers one.

The **Workflows diagram on Android** job runs on pushes to `main` and `check/` branches, on pull requests and
on manual runs. It builds one fixture APK and over-the-air update from `e2e/android-workflows/`. It opens the
released `commentAnswering` graph in dark mode with three-button navigation, force-stops the app and
checks that it reopens on that workflow in light mode with gesture navigation and model groups added.
In dark mode it also leaves Jive and returns from the page and from fullscreen, holding the session check open to confirm
the diagram stays drawn where it was. It then reopens Jive after Android ends its process, and after a newer update is
published: it fails when Jive restarts into that on the return that downloads it or after another short absence, or doesn't
after 5 minutes away. Nothing waits for those minutes: the check moves Android's clock on by them, since Jive measures an
absence by it, has Android freeze Jive and ends its connections, as a real absence does, and sets the clock back afterwards.
So `logcat.txt` is 5 minutes ahead there. `dark-reopen.json` records which of these kept the process, the document and the drawing.
It also drops every connection and holds the answers back, takes the phone offline and reconnects it, and
opens Jive with every server silent after Android ended it. `dark-kept.json` records whether the workflow stayed drawn
in each.
In light mode it expands the workflow with the model tooltip open, types a comment with Android's keyboard up, and opens a
sub-workflow and comes back, all without leaving fullscreen. It then taps a step on the page itself. The comments must be at
the bottom of the screen, and the page must stay where it was while typing, after **Back** and after **Close**.
Last, in both modes, it captures the Connectors list (`light-connectors-list.png`, `dark-connectors-list.png`) with two
accounts that share a display name and connection type and have distinct canonical IDs, confirming each row shows its
disambiguating canonical ID and holds its text. It then opens the setup-incomplete account (checking its canonical ID
breadcrumb), checks that each permission row holds its text, verifies the remaining SSH key step so setup completes, and
ends by removing the account's row while a finger holds it, failing when the next tap does nothing.
The Apple passkey job checks which credentials the extension offers and verifies the CryptoKit derivation on macOS.
The Android job runs the Kotlin tests against the same test vector as Swift and JavaScript, then runs
`e2e/android-workflows/passkeys.ts`, which makes Jive the emulator's passkey
provider and opens a website in Firefox and in Chrome. In each, a site that lists an unknown credential must see no Jive
entry, one that lists Jive's must see exactly one and be able to verify its signature, and a new passkey must be made. The
test sets a PIN on the emulator, enters it in Android's prompt and reads from each answer whether the website is told the
person was verified. It also cancels the prompt, turns and locks the phone while it is open, asks with "discouraged", and
takes the PIN away. It removes the PIN at the end.
The test compares the fullscreen canvas with the system bar bounds Android reports. Each launch checks the update ID,
the first visible step and its connections, **In progress**, **Finished**, **Average**, path selection, fullscreen,
comments and **Back** in fullscreen, pan, zoom, the key overlay, start and end navigation and scrolling beside the diagram. It also presses
**Next start** in the same moment as **Expand workflow** and as **Exit fullscreen**, before the app has laid out the other view, and fails when
the start isn't halfway down the part of the workflow that then shows. GitHub saves screenshots and layout readings in the `android-workflows-412x915`
artifact. A failure stops deploy planning and deployment.

The pipeline audit runs every browser test against the web export, so a failing one stops the release, and so does one in a
new `e2e/*.e2e.ts` file with nothing else to change. Four of them stand up real Convex servers on the runner: sign-in,
layout and live sync run `@jive-sh/server`, and connector sign-in runs a small stand-in for an organization’s server. The
audit deletes both servers once the tests pass (`test:e2e:remove-servers`), because the shared pipeline uploads the whole
folder for the deploy job.

The tests that use fixture servers check phone and desktop layouts in both themes, including linked comparisons,
path selection, fullscreen, centering at different zoom levels, comments, task inspection and the separation of live and static model details.
The workflow page, its live readings and the Android check each run against a server with `activityNow` and `activityFinished` and one without. Screenshots go
to `.e2e/public-review/`, `.e2e/workflow-page/` and `.e2e/workflow-fullscreen/`. The shared pipeline includes them in `build-output` on
deploying runs.

### Signing in on a preview

Once a pull request’s preview is deployed, its deploy job runs `e2e/signIn.preview.ts` against it
([how](https://github.com/jive-sh/jive-abstract-app-expo#tests-of-a-deployed-preview)), and the pull request’s check fails when it does.
Nothing is stood in for: headless Chromium opens the preview’s own address, creates an account with a software passkey, reloads, finds the
passkey in Keychain, logs out, signs in again with the same passkey and opens Organizations.

- **A preview that talks to production’s server** can’t be signed in to ([Deploying](#deploying)), so the test is skipped, and the job’s
  log says why. A preview whose `/preview-client.json` can’t be read fails.
- **Production** is never written to. Accounts are made over HTTP, and every HTTP request the page makes to production’s server is dropped. The
  test fails if the page makes one or opens a live connection there.
- **When it fails**, the log has the step, the text the page showed, the servers it spoke to and its uncaught errors. The pipeline keeps no
  files of a deploy job. By hand, the test also saves a screenshot of each step to `.e2e/preview/`:

```sh
JIVE_PREVIEW_URL=https://jive-sh--pr-<number>-<commit>.expo.app/ bun run test:browser ./e2e/signIn.preview.ts
```

Each run leaves one account on the preview’s server.

## Devices

Each phone and browser says which device its session is on (`src/deviceCheckIn`): `POST /device-check-in` on the server's
site with the session token, the device's kind and name, and a secret only that device holds: 32 random bytes made once
per install or browser profile, kept through signing out and sent nowhere else. It is sent after a sign-in, at launch and
on coming to the front, at most once a minute, and at once when an update check finishes; a check-in that fails changes nothing on the page. Each one says what runs: this package's version and, in the app, the runtime version, channel, running update and what the last update check ended in, so the server records which release each phone runs. A downloaded update that waits is reported as `waiting:longAbsence`, or while something holds it with the kinds of work that do, such as `waiting:form,passkey` (`HOLD_KINDS` in `src/appUpdate/holds.ts` lists them). Just after a return it still names what held before, so `background` there is normal; a phone that keeps reporting the same kind of work has a hold that nothing released. A phone adds its
push token only when it may already notify; it never asks for that. The device list, history and Remote approval all read
what the server made of these.

**Log out** ends the device’s sessions and push registration on the server. If the call fails, or the session can't be deleted from the device, the app keeps the local session and shows a problem label.

## Phone approval

Once an account has a phone that is signed in, a program's sign-in request can be approved on it, and the program then
gets its session. The person signs in to the app with their `jive.sh` passkey and turns on Remote approval. When a program
opens a sign-in request naming the account (`signInRequests:open({ previousSessionToken })`), `@jive-sh/server` pushes
it through Expo's push service; tapping the notification opens the request and asks for the passkey, which approves
it through `auth:signIn`, as the website does. The passkey works in the app because jive.sh's
`/.well-known/assetlinks.json`, which the deploy writes from the signing keys EAS holds, grants `sh.jive.app`
`delegate_permission/common.get_login_creds`; the server accepts the app's `android:apk-key-hash:` origin from the
same file.

**A phone without the account's passkey.** A passkey in iCloud Keychain does not reach an Android phone. So "Add a phone" on the website asks for one of the
account's passkeys (`keychain:phoneLinkChallenge`), opens a link with it (`keychain:openPhoneLink`), and shows `/add-phone?request=<id>&claim=<secret>` as a QR code; the phone's camera opens
it in the app (App Links), which claims that session (`signInRequests:claim`), creates a passkey on the phone with the
account's own user handle (`auth:addPasskeyOptions`, `auth:addPasskey`) and opens Sessions. When the server
refuses the passkey, the page shows a short label. To enable Session admin, turn on the switch in Sessions and
confirm with the account's passkey. The link works once in ten minutes. A phone that already holds the account's
passkey skips passkey creation.

Push on Android needs Firebase Cloud Messaging: the Firebase project `jive-sh`
holds Android app `sh.jive.app`, whose client config is `google-services.json` (not a secret, committed so EAS Build
receives it), and EAS holds the FCM v1 key of the `expo-push@jive-sh.iam.gserviceaccount.com` service account,
which Expo's push service sends with. iOS comes later; it needs an Apple Developer membership on the EAS project.

## Deploying

The `Production` environment deploys to `https://jive-sh.expo.app/`, and with `domain: "jive.sh"` the
deploy registers `jive.sh` on the EAS project and logs the DNS records it needs. EAS custom domains need a paid Expo
plan. The EAS project is `jive-sh/jive-sh`, linked once by `eas init` (its id is in `app.json`). The repository holds
one secret, `EXPO_TOKEN`, a token of the `jive-ci` robot in the `jive-sh` Expo account. With Android on, a deploy starts an EAS
Build of the `production` profile when no build exists for the app version (`runtimeVersion` is `appVersion`, so a
version bump in `app.json` makes a new APK), then publishes the JavaScript as an EAS Update to channel `production`,
which installed apps pick up. A project's first build generates the Android keystore EAS holds.

A pull request from a branch of this repository gets its own copy of the website, at
`https://jive-sh--pr-<number>-<commit>.expo.app/` ([jive-abstract-app-expo](https://github.com/jive-sh/jive-abstract-app-expo#readme)).
When `@jive-sh/server` has a pull request from a branch of the same name, the preview talks to that one’s own server, where anyone can
create an account with a passkey of that preview’s address. Open the server’s first: an app built before its server is published talks to
production, as one with no such branch does, and nobody can sign in there, because a passkey for `jive.sh` works only on `jive.sh`. The
preview’s `/preview-client.json` says which it is. To move such a preview to the server’s, push another commit: running the same one’s
pipeline again keeps its deployment. Each preview with a server of its own is [signed in to](#signing-in-on-a-preview) before its check passes.

The workflow diagram uses Expo’s own DOM WebView on Android. Runtime 0.13.0 derives organization sessions in the native passkey provider. The APK
offers only passkeys a website accepts and asks for a fingerprint, a face or the screen lock before it uses one. It also
adds two native modules no screen uses yet: `expo-web-browser`, which opens a web page in a browser tab over the app, and
`modules/installed-app-version`, which reads the installed Firefox's version (`getInstalledAppVersion`); Firefox is the
only app that module's manifest makes visible to Jive. Like 0.11.0's, it carries the native OS Passkey Provider (`modules/passkey-provider`, `JiveCredentialProviderService`,
`JivePasskeyActivity`, plus `isProviderEnabled` and `openProviderSettings`), the DOM WebView, and Jive's icon and
splash. 0.10.0 introduced the native OS Passkey Provider without the `isProviderEnabled` / `openProviderSettings`
methods. 0.9.0 removed the app's own installer
(`modules/app-installer`, a local Expo module whose install confirmation never opened on a phone), with its permissions
to install packages.
JavaScript that needs native code an APK lacks would
crash it, so `package.json` pins every package with native code to the exact version it was built with,
`src/theme/tamagui.ts` is the only place Tamagui is imported from and never imports its Sheet (which loads
`react-native-safe-area-context`), and an override keeps `react-native-reanimated` and `react-native-worklets`
uninstalled. `patches/react-native@0.88.0.patch` changes only JavaScript, so it reaches phones as an update: without it, a
touch whose view is removed under the finger makes the app ignore the next tap
([react-native#59519](https://github.com/facebook/react-native/issues/59519)). React Native 0.88.2 has the fix (0.88.1 doesn't), so
moving to it or later deletes the patch and its `patchedDependencies` entry. A change of runtime reaches installed phones by itself (`src/appBuildUpdate`): the deploy waits for the new
build, verifies the upgrade on an Android emulator, then names it in `/install-links.json`, and each phone still on the
old runtime takes that file's word on its next launch: it shows only the page asking to update and hands the new APK to
the browser.
The last update for runtime 0.11.0 is 0.77.0.
The last update for runtime 0.10.0 is 0.73.0, for runtime 0.9.0 is 0.72.0, for runtime 0.8.0 is 0.61.6, and for runtime 0.5.0 is 0.59.0. 0.11.0 to 0.13.0 were published for runtime 0.6.0, whose APK (EAS build
dac8e237) gets no further updates.

Until 0.3.0 this package was also the backend, a Cloudflare Worker with D1 and KV; that code is in git history
(`a38bd68`).
