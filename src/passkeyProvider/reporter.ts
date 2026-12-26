import { api } from "@jive-sh/server-client";
import { serverWithoutRenewal } from "../server";
import { onSessionChanged, sessionIsCurrent } from "../sessionState";
import { passkeyProviderBridge } from "./index";
import { createPasskeyProviderReporter } from "./sync";

/**
 * Singleton native OS passkey-provider status reporter backed by `sessions:reportPasskeyProvider` on `@jive-sh/server`.
 * No-op on web and on older native builds (`0.10.0` and earlier) that lack `isProviderEnabled`.
 */
export const passkeyProviderReporter = createPasskeyProviderReporter({
  bridge: passkeyProviderBridge,
  isCurrentSession: sessionIsCurrent,
  report: ({ sessionToken, enabled }) =>
    serverWithoutRenewal.mutation(api.sessions.reportPasskeyProvider, { sessionToken, enabled }),
});

onSessionChanged(() => {
  passkeyProviderReporter.reset();
});
