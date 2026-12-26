import type { Option } from "effect";

/**
 * Phone approval: this phone receives the account's program sign-in requests as notifications
 * for a device with Session admin enabled.
 */
export interface PhoneApproval {
  readonly supported: boolean;
  /** Asks for permission as part of enabling Session admin. None when the person refuses, which leaves push disabled. */
  askForPushToken(): Promise<Option.Option<string>>;
  /** This phone's Expo push token when it may already notify, and none otherwise. Never asks for permission. */
  getPushTokenIfAllowed(): Promise<Option.Option<string>>;
}
