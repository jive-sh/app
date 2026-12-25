import { makeFunctionReference } from "./convex/functions";

/**
 * Generic passkey-backed 2FA setup for a connector connection (`connectors:groups` -> `passkeySetup`,
 * verified via `connectors:markPasskeyVerified`). Driven entirely by server-provided metadata so any
 * passkey-backed connector works without system-specific UI code.
 */

export type PasskeySetup = {
  readonly rpId: string;
  readonly tfaSetupUrl: string | null;
  readonly instructions: string;
  readonly signerConfigured: boolean;
  readonly verified: boolean;
  readonly verifiedAt: number | null;
};

export type MarkPasskeyVerifiedResult =
  | {
      readonly status: "verified";
      readonly connectionId: string;
      readonly account: string;
      readonly passkeyId: string;
      readonly verifiedAt: number;
    }
  | {
      readonly status: "refused";
      readonly reason: string;
    };

export const markPasskeyVerifiedRef = makeFunctionReference<
  "mutation",
  { connectionId: string },
  MarkPasskeyVerifiedResult
>("connectors:markPasskeyVerified");

const VALID_RP_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Validates a connector's 2FA setup deep link: must be an `https:` URL with no embedded credentials or
 * non-default port whose origin matches `https://${rpId}` exactly.
 */
export function passkeySetupUrl(input: { readonly rpId: string; readonly tfaSetupUrl: string | null }): string | undefined {
  const { rpId, tfaSetupUrl } = input;
  if (tfaSetupUrl === null || tfaSetupUrl === "" || tfaSetupUrl.trim() !== tfaSetupUrl) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(tfaSetupUrl)) return undefined;
  if (!VALID_RP_ID.test(rpId)) return undefined;
  let url: URL;
  try {
    url = new URL(tfaSetupUrl);
  } catch {
    return undefined;
  }
  const expectedOrigin = `https://${rpId.toLowerCase()}`;
  if (url.protocol !== "https:" || url.origin !== expectedOrigin || url.port !== "" || url.username !== "" || url.password !== "") {
    return undefined;
  }
  return url.href;
}

/** Decodes optional `passkeySetup` metadata from `connectors:groups`, staying backward compatible when omitted. */
export function decodePasskeySetup(raw: unknown): PasskeySetup | undefined {
  if (raw === undefined || raw === null || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.rpId !== "string"
    || (record.tfaSetupUrl !== null && typeof record.tfaSetupUrl !== "string")
    || typeof record.instructions !== "string"
    || typeof record.signerConfigured !== "boolean"
    || typeof record.verified !== "boolean"
    || (record.verifiedAt !== null && typeof record.verifiedAt !== "number")
  ) {
    return undefined;
  }
  return {
    rpId: record.rpId,
    tfaSetupUrl: record.tfaSetupUrl,
    instructions: record.instructions,
    signerConfigured: record.signerConfigured,
    verified: record.verified,
    verifiedAt: record.verifiedAt,
  };
}

export type PasskeySetupView =
  | {
      readonly mode: "verified";
      readonly badge: "✓ Passkey registered";
      readonly detail: "Automated 2FA ready";
    }
  | {
      readonly mode: "member-pending";
      readonly status: "Not registered";
      readonly detail: "Owners only";
    }
  | {
      readonly mode: "setup";
      readonly title: "Register passkey for automated 2FA";
      readonly setupUrl: string | undefined;
      readonly openLabel: string;
      readonly steps: ReadonlyArray<string>;
      readonly signerWarning: string | undefined;
      readonly confirmLabel: "I've added the key";
    };

/** Pure view-model for `ConnectorPasskeySetup`, driven strictly by `connectorName` and `passkeySetup`. */
export function passkeySetupView(input: {
  readonly connectorName: string;
  readonly passkeySetup: PasskeySetup;
  readonly canConnect: boolean;
}): PasskeySetupView {
  const { connectorName, passkeySetup, canConnect } = input;
  if (passkeySetup.verified) {
    return {
      mode: "verified",
      badge: "✓ Passkey registered",
      detail: "Automated 2FA ready",
    };
  }
  if (!canConnect) {
    return {
      mode: "member-pending",
      status: "Not registered",
      detail: "Owners only",
    };
  }
  const trimmedName = connectorName.trim();
  const openLabel = trimmedName === "" ? "Open 2FA settings" : `Open ${trimmedName} 2FA settings`;
  const setupUrl = passkeySetupUrl({ rpId: passkeySetup.rpId, tfaSetupUrl: passkeySetup.tfaSetupUrl });
  const instructions = passkeySetup.instructions.trim();
  const steps: string[] = [];
  if (setupUrl !== undefined) steps.push(`${openLabel}.`);
  if (instructions !== "") steps.push(instructions);
  steps.push("Return here and select \"I've added the key\".");
  return {
    mode: "setup",
    title: "Register passkey for automated 2FA",
    setupUrl,
    openLabel,
    steps,
    signerWarning: passkeySetup.signerConfigured ? undefined : "Passkey signer isn’t configured on this organization’s server yet.",
    confirmLabel: "I've added the key",
  };
}

export type PasskeyMutationClient = {
  mutation(
    mutation: typeof markPasskeyVerifiedRef,
    args: { connectionId: string },
  ): Promise<MarkPasskeyVerifiedResult>;
};

export async function markPasskeyVerifiedOnClient(
  client: PasskeyMutationClient,
  connectionId: string,
): Promise<MarkPasskeyVerifiedResult> {
  return await client.mutation(markPasskeyVerifiedRef, { connectionId });
}

/** Interprets a `connectors:markPasskeyVerified` reply for UI state updates. */
export function interpretPasskeyVerifyReply(
  reply: MarkPasskeyVerifiedResult,
): { readonly verified: true } | { readonly verified: false; readonly error: string } {
  if (reply.status === "verified") return { verified: true };
  const reason = reply.reason.trim();
  return { verified: false, error: reason === "" ? "Passkey not verified" : reason };
}
