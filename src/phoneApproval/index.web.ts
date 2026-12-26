import { Option } from "effect";
import type { PhoneApproval } from "./interface";

export const phoneApproval: PhoneApproval = {
  supported: false,
  askForPushToken: async () => Option.none(),
  getPushTokenIfAllowed: async () => Option.none(),
};
