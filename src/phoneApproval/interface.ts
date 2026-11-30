/**
 * Phone approval: this phone receives the account's program sign-in requests as notifications
 * (`@jive-sh/server`'s `approvalDevices`). Only the app on a phone can turn it on; the website says so instead.
 */
export interface PhoneApproval {
  readonly supported: boolean;
  /** Whether this phone is one of the account's approval devices. */
  isOn(sessionToken: string): Promise<boolean>;
  /** Asks for permission to notify, then registers this phone's Expo push token with the account. */
  turnOn(sessionToken: string): Promise<void>;
  turnOff(sessionToken: string): Promise<void>;
  /** This phone's Expo push token when it may already notify; undefined otherwise. Never asks for permission. */
  pushTokenIfAllowed(): Promise<string | undefined>;
}
