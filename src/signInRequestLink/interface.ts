import type { Option } from "effect";
import type { LinkedSignInRequest, PhoneLink } from "./parse";

/**
 * The sign-in request the person came to approve, and how they came: by opening a `/login?request=<id>` link, or
 * by tapping the app's sign-in notification. A notification tap was already the person's yes, so the approval page
 * asks for the passkey at once instead of waiting for a button.
 */
export interface ApprovalVisit extends LinkedSignInRequest {
  readonly kind: "approve";
  readonly openedFrom: "link" | "notification";
}

/** The phone scanned the "Add a phone" QR code a signed-in computer shows on jive.sh. */
export interface AddPhoneVisit {
  readonly kind: "addPhone";
  readonly link: PhoneLink;
}

export type Visit = ApprovalVisit | AddPhoneVisit;

/**
 * The visit the app was opened for, and `goHome`, which leaves it for the account page at `/`: after signing in on the
 * login page, and after approving a program's sign-in request.
 */
export interface CurrentVisit {
  /** The same object until another link or notification opens the app. */
  readonly maybeVisit: Option.Option<Visit>;
  goHome(): void;
}
