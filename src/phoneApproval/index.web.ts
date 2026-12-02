import type { PhoneApproval } from "./interface";

export const phoneApproval: PhoneApproval = {
  supported: false,
  requestPushToken: async () => undefined,
  pushTokenIfAllowed: async () => undefined,
};
