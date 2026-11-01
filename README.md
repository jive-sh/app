# @jive-sh/app

Jive's website at `jive.sh`: only the frontend, an [Expo](https://expo.dev) app (web only for now) extending
[`jive-abstract-app-expo`](https://github.com/jive-sh/jive-abstract-app-expo), whose pipeline exports it and deploys
it to EAS Hosting. Everything it shows comes from [`@jive-sh/server`](https://github.com/jive-sh/server), called
through its published client, `@jive-sh/server-client`, whose `convexUrl` is the server's address.

## Pages

| Path | What it does |
| --- | --- |
| `/` | Create an account (a passkey and nothing else) or sign in with a `jive.sh` passkey; signed in, shows the account's handle and passkey count, and signs out. |
| `/login?request=<id>` | A program on this person's machine (a CLI or the Jive daemon) is waiting to be signed in: shows the request's confirmation code to compare with the program's, then signs in or registers with that request, which approves it. The program claims its own session from the server. |

The session token lives in `sessionStorage`, never in a cookie, and is sent as the `sessionToken` argument of each
call. `src/` holds only React Native code; the web build is react-native-web.

## Deploying

The `Production` environment deploys to `https://jive-sh.expo.app/`, and with `web.customDomain: "jive.sh"` the
deploy registers `jive.sh` on the EAS project and logs the DNS records it needs. EAS custom domains need a paid Expo
plan. The EAS project is `jive-sh/jive-sh`, linked once by `eas init` (its id is in `app.json`). The repository holds
one secret, `EXPO_TOKEN`, a token of the `jive-ci` robot in the `jive-sh` Expo account.

Until 0.3.0 this package was also the backend, a Cloudflare Worker with D1 and KV; that code is in git history
(`a38bd68`).
