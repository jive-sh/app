import { Clipboard } from "react-native";
import type { TextClipboard } from "./interface";

/** React Native's own clipboard: deprecated, but its native half is in every installed app, so it works over the air. */
export const clipboard: TextClipboard = {
  async write(text) {
    Clipboard.setString(text);
  },
};
