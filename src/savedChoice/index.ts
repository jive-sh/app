import * as SecureStore from "expo-secure-store";
import { choiceOf, type ChoiceOptions, type SavedChoice } from "./interface";

export * from "./interface";

/** The app keeps a choice with `expo-secure-store`, the one on-device store the installed app already carries. */
export const savedChoice = <Choice extends string>(options: ChoiceOptions<Choice>): SavedChoice<Choice> => ({
  fallback: options.fallback,
  read: async () => choiceOf(options, await SecureStore.getItemAsync(options.key)),
  save: (choice) => SecureStore.setItemAsync(options.key, choice),
});
