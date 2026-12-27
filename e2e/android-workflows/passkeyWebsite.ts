import "../support/inPage";
import { Option, pipe, Schema } from "effect";
import { ASKS, type Ask, type WebsiteAnswer } from "./websiteAnswer";

/** The website `passkeys.ts` serves, whose buttons each ask the browser for a passkey. It posts what it got. */
const { all, attribute, pick } = window.inPage;

const main = pick(HTMLElement, "main");
const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (character) => character.charCodeAt(0));
const text = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
const given = (name: string) => bytes(attribute(main, "data-" + name));

const listing = (id: Uint8Array<ArrayBuffer>, userVerification: UserVerificationRequirement) =>
  navigator.credentials.get({
    publicKey: {
      challenge: given("challenge"),
      rpId: "localhost",
      userVerification,
      timeout: 120_000,
      allowCredentials: [{ type: "public-key", id }],
    },
  });
/** It leaves its own id out, as a website may. */
const creating = (userVerification: UserVerificationRequirement) =>
  navigator.credentials.create({
    publicKey: {
      challenge: given("challenge"),
      rp: { name: "Passkey website" },
      user: { id: new TextEncoder().encode("fixture"), name: "fixture", displayName: "Fixture" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      timeout: 120_000,
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification },
    },
  });
const requests: Readonly<Record<Ask, () => Promise<unknown>>> = {
  unknown: () => listing(given("unknown"), "preferred"),
  known: () => listing(given("known"), "preferred"),
  "known required": () => listing(given("known"), "required"),
  "known discouraged": () => listing(given("known"), "discouraged"),
  create: () => creating("preferred"),
  "create required": () => creating("required"),
  "create discouraged": () => creating("discouraged"),
};

const partsOf = (response: AuthenticatorResponse): Readonly<Record<string, string>> => {
  const clientDataJSON = text(response.clientDataJSON);
  if (response instanceof AuthenticatorAssertionResponse) {
    return { clientDataJSON, authenticatorData: text(response.authenticatorData), signature: text(response.signature) };
  }
  if (response instanceof AuthenticatorAttestationResponse) return { clientDataJSON, authenticatorData: text(response.getAuthenticatorData()) };
  return { clientDataJSON };
};

async function answerOf(ask: Ask): Promise<WebsiteAnswer> {
  try {
    const credential = await requests[ask]();
    if (!(credential instanceof PublicKeyCredential)) throw new Error("The browser gave no passkey");
    return { kind: "got", ask, id: credential.id, parts: partsOf(credential.response) };
  } catch (error) {
    return { kind: "refused", ask, error: String(error) };
  }
}

const state = pick(HTMLElement, "#state");
const getAsk = Schema.decodeUnknownOption(Schema.Literals(ASKS));
for (const button of all(HTMLButtonElement, "button")) {
  button.addEventListener("click", () => {
    pipe(
      getAsk(attribute(button, "data-ask")),
      Option.map(async (ask) => {
        state.textContent = "asked " + ask;
        const answer = await answerOf(ask);
        await fetch("/passkey-answer", { method: "POST", body: JSON.stringify(answer) });
        state.textContent = "answered " + ask;
      }),
    );
  });
}
