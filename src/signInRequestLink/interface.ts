import type { PhoneLink, SignInRequestId } from "./parse";

/**
 * The sign-in request the person came to approve, and how they came: by opening a `/login?request=<id>` link, or
 * by tapping the app's sign-in notification. A notification tap was already the person's yes, so the approval page
 * asks for the passkey at once instead of waiting for a button.
 */
export interface ApprovalVisit {
  readonly kind: "approve";
  readonly requestId: SignInRequestId;
  readonly openedFrom: "link" | "notification";
}

/** The phone scanned the "Add a phone" QR code a signed-in computer shows on jive.sh. */
export interface AddPhoneVisit {
  readonly kind: "addPhone";
  readonly link: PhoneLink;
}

export type Visit = ApprovalVisit | AddPhoneVisit;
