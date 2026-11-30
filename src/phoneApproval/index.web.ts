import type { PhoneApproval } from "./interface";

const unsupported = () => Promise.reject(new Error("Phone approval is turned on in the Jive app on a phone."));

export const phoneApproval: PhoneApproval = {
  supported: false,
  mayNotify: async () => false,
  turnOn: unsupported,
  turnOff: unsupported,
  pushTokenIfAllowed: async () => undefined,
};
