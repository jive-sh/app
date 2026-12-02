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
  readonly approvalLinkSecret?: string;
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
  readonly visit: Visit | undefined;
  goHome(): void;
}
