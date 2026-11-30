import * as SecureStore from "expo-secure-store";
import { APPEARANCE_CHOICE_KEY, appearanceChoiceOf, type AppearanceChoiceStore } from "./interface";

export * from "./interface";

/**
 * The app keeps the choice with `expo-secure-store`, the one on-device store the installed app already carries, so the
 * choice ships in an over-the-air update without a new build.
 */
export const appearanceChoiceStore: AppearanceChoiceStore = {
  read: async () => appearanceChoiceOf(await SecureStore.getItemAsync(APPEARANCE_CHOICE_KEY)),
  save: (choice) => SecureStore.setItemAsync(APPEARANCE_CHOICE_KEY, choice),
};
