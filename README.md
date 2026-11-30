# @jive-sh/app

Jive's website at `jive.sh` and its Android app: only the frontend, one [Expo](https://expo.dev) app extending
[`jive-abstract-app-expo`](https://github.com/jive-sh/jive-abstract-app-expo), whose pipeline exports the web app to
EAS Hosting and builds the Android app (`sh.jive.app`) on EAS Build as an internally distributed APK. Everything it shows comes from [`@jive-sh/server`](https://github.com/jive-sh/server), called
through its published client, `@jive-sh/server-client`, whose `convexUrl` is the server's address.

## Pages

| Path | What it does |
| --- | --- |
| The home page | Laid out like ozy-app's navbar: a full-width row of two equal tabs at the top, **Accounts** and **Organizations**, the open one filled, and the open tab's page under it. On the website the open tab and organization are the address (`src/place`), so a link opens them and Back returns to the last one; in the app it starts at Accounts. |
| `/`, the Accounts tab | Create an account (a passkey and nothing else) or sign in with a `jive.sh` passkey; signed in, shows the account's handle and passkey count, signs out, and shows **Security key**: the account's SSH public key from `ssh:publicKey`, in full as one OpenSSH line, with Copy on the website (selectable text in the app). |
| `/login` | The login page: the same screen as `/`; once signed in, the address becomes `/`. |
| `/login?request=<id>` | A program on this person's machine (a CLI or the Jive daemon) is waiting to be signed in: Sign in or Create an account with that request, which approves it; no code to compare. The page then goes home to `/`, signed in. The program claims its own session from the server. Above the buttons it shows what `signInRequests:describe` returns: **Asked by**, each program that asked as its chain from the oldest ancestor to the direct caller (`launchd › agenticloud-connect › jive login`); **Machine**, the nickname the account gave the machine, or its operating system's name; **Key**, three words from the machine key's public half, so a machine that copies a nickname still shows another key name; **Trust**, a green ✓ Trusted machine, or ⚠ Not trusted on a highlighted row (they differ in symbol, words and shape, not color alone), since trust is there to make a fake machine stand out; **Near**, the city, region and country the server looked the address up as; and **IP address**. For a machine the account doesn't trust yet it also shows **Trust this machine**, unticked, with a Nickname field starting at the machine's name; ticked, the approving `auth:signIn` or `auth:register` sends that name as `trustedMachineName`, and later requests from that machine show it by that name, trusted. Trust changes only that label: every sign-in still asks for the passkey. Requests from the Jive app name no machine, so they show no machine rows and no box. A request from jive 0.12 or older, which also names no machine, shows **Machine** as ⚠ Unknown machine on the highlighted row, saying an old version of jive can't say which machine it is and to run `jive upgrade` there, and **Last signed in**, when that machine last signed in. In the app, the same screen opens from a `https://jive.sh/login?request=<id>` link (App Links) or a sign-in notification; from a notification it asks for the passkey at once, leaving the machine's trust as it was, and cancelling that prompt leaves the screen with Trust this machine. |
| `/`, signed in | Also **Machines**: every machine whose sign-in request the account approved (`machines:list`), the one that signed in last first, each with its nickname, **Key** (the three-word name from its public key), **Trust** (✓ Trusted, or ⚠ Not trusted on a highlighted box, in words and symbol as well as colour), **Near** (roughly where its last approved request came from, or Unknown) and **Last signed in**. An untrusted machine offers **Trust this machine**, with a nickname field starting at its OS name (`machines:trust`); a trusted one offers **Rename** (`machines:rename`) and **Untrust** (`machines:untrust`), which keeps the nickname. Requests from jive 0.12 or older name no machine, so they add none. |
| `/`, anyone | **Appearance**: System, Light or Dark, saved on this device (`localStorage` on the website, the platform keystore in the app); System, the default, follows the browser's or phone's light or dark setting. The chosen one is filled and marked ✓. |
| `/organizations`, the Organizations tab | A vertical dropdown of every organization registered on Jive (`organizations:list`), with **+ New** as its last entry. Jive records no organization membership yet, so the tab says there is no role or member list. |
| `/organizations?name=<name>` | That organization's page: its code repositories and its **Convex server**: Managed or Self-hosted, in words, and the server's address. An organization with no server has no server row. A managed one also has **This month**: what its Convex deployment used this calendar month (UTC), as the server reads it from the deployment (`organizations:usage`): each metric with its figure, a dollar amount as money (`src/usageFigure`), a note when Convex has not loaded all earlier usage yet, or why the deployment did not answer. |
| `/organizations/new` | **+ New**: a name, then Managed (a Convex server Jive creates in its own Convex team) or Self-hosted (the server's address and admin key); Create calls `organizations:create` and opens the new organization's page. |
| Every page | Drawn with [Tamagui](https://tamagui.dev) 3 in the chosen theme: `tamagui.config.ts` makes Tamagui's light and dark themes with the app's palettes over them (`src/theme/palettes.ts` holds every colour), `src/theme` puts `TamaguiProvider` at the root with the theme the Appearance choice names, and `src/theme/components.tsx` holds the Tamagui components the pages are built from, scrolling, and ending with the version line: `Jive <this package's version> · website` on the website; in the app `Jive <version> · runtime <runtime version> · update <EAS update id>, published <when>`, or `· built-in, no update running` when the app runs the code its APK was built with (`src/runningVersion`, from expo-updates). |
| `/` in the app, signed in | Also **Phone approval**: turn it on and this phone receives the account's program sign-in requests as notifications. |
| `/` on the website, anyone | **The Jive app**: on a computer, a QR code for the Android app's install page; on an Android phone, an "Install the Jive app" link to it. The link comes from `/install-links.json`, which every deploy writes from the newest EAS build of the production profile (jive-abstract-app-expo's install links), so it is never in this code. |
| `/` on the website, signed in | Also **Add a phone**: asks for one of the account's passkeys and shows the link it opens (`keychain:openPhoneLink`) as a QR code. |
| `/add-phone?request=<id>&claim=<secret>` | In the app, opened by scanning that QR code: claims the session, creates a passkey on the phone for the account, and turns on phone approval, each step on its own. On the website it says to open the link on the phone. |

The session token is sent as the `sessionToken` argument of each call. `src/` holds only React Native code; the web
build is react-native-web. What differs by platform is one interface per concern, with `index.web.ts` for the website
and `index.ts` for the app, which Metro picks by platform:

| Module | Website | App |
| --- | --- | --- |
| `src/device` | Token in `sessionStorage` (never a cookie); passkeys through `@simplewebauthn/browser` | Token in the platform keystore (`expo-secure-store`); passkeys through `react-native-passkeys` (Credential Manager on Android) |
| `src/phoneApproval` | Not supported | Notification permission, the `sign-in-requests` channel, the Expo push token registered with `approvalDevices:enable` |
| `src/signInRequestLink` | The page's URL | App Links and the last notification tap |
| `src/appearanceChoice` | The theme choice in `localStorage` | The theme choice in the platform keystore (`expo-secure-store`, which the installed APK already carries, so the choice ships over the air) |
| `src/place` | The page's address (`/`, `/organizations`, `/organizations?name=<name>`, `/organizations/new`), pushed when a tab or organization is chosen | Kept in memory, starting at Accounts |
| `src/appUpdate` | Nothing to do: the website runs what it was served | On launch and each return to the front: checks, downloads and restarts into a newer version by itself, once per update, never while a sign-in request, a passkey prompt or a form with text is open (`useHoldRestart`, `withoutRestart`); the version line says which of these it is doing |
| `src/runningVersion` | This package's version | This package's version, the runtime version, and the running update's id and publish time (`expo-updates`) |

## End-to-end test

`bun run test:e2e` (`e2e/signIn.test.ts`) drives the web export the deploy uploads (`dist/web/Production`, written by
`jive:cicd:build`) in headless Chromium with Chrome's virtual passkey authenticator, against `@jive-sh/server` on an
anonymous local Convex backend. The server is cloned into the gitignored `.e2e/` at the commit the installed
`@jive-sh/server-client` was generated from (its `deployment.sourceCommitSha`), and the page's calls to the client's
`convexUrl` are answered by the local backend, so the bundle runs unchanged. It creates an account on `/login`, lands on
`/` showing the key `ssh:publicKey` returns, copies it, and approves a program's sign-in request that ends on `/`.
Then it opens requests the way `jive-daemon` does, signed with a test machine key at the backend's
`POST /sign-in-requests`, and checks the page shows the programs, the machine, its key name, ⚠ Not trusted, the place (from a fake location service the local server is pointed at) and the address;
approving unticked leaves the machine untrusted, and ticking Trust this machine with a new name makes the next request
show that name, ✓ Trusted machine and no box. The home page then lists that machine with its key name, trust, place and
last sign-in, and Untrust, Trust (its nickname field starting at the OS name) and Rename change it and its next request;
the Organizations tab's dropdown lists an organization seeded on the local backend, and choosing it opens its page, with
its repository, at its own address; a link to a managed and to a self-hosted organization opens its page naming its
server's kind and address; + New creates a self-hosted organization and opens its page; Appearance's System follows the browser's
emulated light or dark setting, Light and Dark override it and the choice survives a reload; and every page ends with
the version line. It saves what the page looked like at each of those steps to
`.e2e/screenshots/`. On a laptop run it with `HOME` set to a scratch folder (`.e2e-home` is gitignored).

## Phone approval

Alex (2026-11-01): "once an account is registered someone can enable phone approval such that authn requests from cli
will come to a signed in phone and if i approve on my phone then the session token will be granted to the
requestor". The person signs in to the app with their `jive.sh` passkey and turns on Phone approval. When a program
opens a sign-in request naming the account (`signInRequests:open({ previousSessionToken })`), `@jive-sh/server` pushes
it through Expo's push service; tapping the notification opens the request and asks for the passkey, which approves
it through `auth:signIn`, as the website does. The passkey works in the app because jive.sh's
`/.well-known/assetlinks.json`, which the deploy writes from the signing keys EAS holds, grants `sh.jive.app`
`delegate_permission/common.get_login_creds`; the server accepts the app's `android:apk-key-hash:` origin from the
same file.

**A phone without the account's passkey.** A passkey in iCloud Keychain does not reach an Android phone. So "Add a phone" on the website asks for one of the
account's passkeys (`keychain:phoneLinkChallenge`), opens a link with it (`keychain:openPhoneLink`), and shows `/add-phone?request=<id>&claim=<secret>` as a QR code; the phone's camera opens
it in the app (App Links), which claims that session (`signInRequests:claim`), creates a passkey on the phone with the
account's own user handle (`auth:addPasskeyOptions`, `auth:addPasskey`) and turns on phone approval. When the server
refuses the passkey, the page shows its sentence and still turns on phone approval. The link works once,
for ten minutes, like any sign-in request. A phone that already holds the account's passkey skips the passkey
step (the options exclude it).

**Signing out** (`src/signOutSteps.ts`) turns phone approval off on this phone, then ends the session on the server,
then forgets it here. An approval that can't be turned off, or takes more than five seconds, doesn't keep the person
signed in; a session the server didn't end is kept, and the page says so.

Push on Android needs Firebase Cloud Messaging: the Firebase project `jive-sh` (owned by alex.l.leung@gmail.com)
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

The app version, and so the runtime, is 0.5.0, whose APK is the installed app's (EAS build b9715ece), so every deploy reaches
it over the air. JavaScript that needs native code that APK lacks would crash it, so `package.json` pins every package
with native code to the exact version it was built with, `src/theme/tamagui.ts` is the only place Tamagui is imported
from and never imports its Sheet (which loads `react-native-safe-area-context`), and an override keeps
`react-native-reanimated` and `react-native-worklets` uninstalled. 0.11.0 to 0.13.0 were published for runtime 0.6.0,
whose APK (EAS build dac8e237) gets no further updates.

Until 0.3.0 this package was also the backend, a Cloudflare Worker with D1 and KV; that code is in git history
(`a38bd68`).
