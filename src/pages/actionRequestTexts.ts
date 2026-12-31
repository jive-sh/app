import { Option } from "effect";
import type { ActionRequest, Standing } from "../actionRequests";
import { momentText, UNKNOWN } from "./deviceTexts";

/** Every text of the Approvals list and the page of one request that isn't a field's label. */

export const NOTHING_WAITING = "Nothing waiting for you";
export const BACK = "Back to Approvals";

export const COULDNT_LIST_ORGANIZATIONS = "Couldn’t load your organizations.";
export const COULDNT_LIST = "Couldn’t read this organization’s requests.";
export const COULDNT_LOAD = "Couldn’t load this request.";
export const COULDNT_APPROVE = "Couldn’t approve this request.";
export const COULDNT_DENY = "Couldn’t deny this request.";

/** When the server's request is no longer the one on the page as the person approves it. The page then shows the server's. */
export const CHANGED = "This request changed while you had it open, so it wasn’t approved. Read it again before you approve or deny it.";

export const NOT_APPROVED = "⚠ Not approved";
export const NOT_DENIED = "⚠ Not denied";
/** For an answer the server may have taken without saying so. */
export const NOT_CONFIRMED = "⚠ Not confirmed";

export const waitingForText = (names: ReadonlyArray<string>): string => `Waiting for an answer from ${names.join(", ")}`;

export const HEADINGS: Readonly<Record<Standing, string>> = {
  waiting: "Approve Action?",
  approved: "Action Approved",
  used: "Action Approved",
  lapsed: "Approval Expired",
  denied: "Action Denied",
  expired: "Action Request Expired",
};

/** Each has a symbol and words of its own, so none rests on its colour. */
export const STATUS_TEXTS: Readonly<Record<Standing, string>> = {
  waiting: "… Waiting",
  approved: "✓ Approved",
  used: "✓ Approved",
  lapsed: "– Expired before it was used",
  denied: "✕ Denied",
  expired: "– Expired",
};

/** `3:24 PM`: a moment without its day. */
const clockText = (at: number): string => momentText(at).replace(/^.*, /, "");

/** Whether whoever asked has used the approval, and when. */
export const usedText = ({ standing, request }: { readonly standing: "approved" | "used" | "lapsed"; readonly request: ActionRequest }): string =>
  standing === "approved" ? "Not yet" : standing === "lapsed" ? "No" : Option.match(request.maybeConsumedAt, { onNone: () => UNKNOWN, onSome: momentText });

export const kindText = ({ actor }: Pick<ActionRequest, "actor">): "Agent" | "Person" => (actor === "agent" ? "Agent" : "Person");

/** What an ended request means for whoever asked. */
export function endedNote({ standing, request }: { readonly standing: Exclude<Standing, "waiting">; readonly request: ActionRequest }): string {
  const askAgain = `The ${kindText(request).toLowerCase()} has to ask again.`;
  switch (standing) {
    case "approved":
      return `Works once, until ${clockText(request.expiresAt)}.`;
    case "used":
      return "This approval was used, and can’t be used again.";
    case "lapsed":
      return `Nobody used this approval in time. ${askAgain}`;
    case "denied":
      return "This request can’t be used.";
    case "expired":
      return `Nobody answered in time. ${askAgain}`;
  }
}
