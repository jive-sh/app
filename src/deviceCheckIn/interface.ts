import type { Option } from "effect";

/** What the server is told about the device a session is on, and the secret only this device holds. */
export interface ThisDevice {
  readonly kind: "phone" | "browser";
  /** The phone's model, or the browser and its system. */
  readonly osName: string;
  /** 32 random bytes, base64url: made once per install or browser profile, and kept through signing out. Sent nowhere but the check-in. */
  readSecret(): Promise<string>;
  /** The phone's push token when it may already notify; never asks the person for that. */
  getPushToken(): Promise<Option.Option<string>>;
}
