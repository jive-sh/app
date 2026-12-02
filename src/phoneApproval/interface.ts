/**
 * Phone approval: this phone receives the account's program sign-in requests as notifications
 * for a device with Session admin enabled.
 */
export interface PhoneApproval {
  readonly supported: boolean;
  /** Asks for permission as part of enabling Session admin. Permission denial leaves push disabled. */
  requestPushToken(): Promise<string | undefined>;
  /** This phone's Expo push token when it may already notify; undefined otherwise. Never asks for permission. */
  pushTokenIfAllowed(): Promise<string | undefined>;
}
