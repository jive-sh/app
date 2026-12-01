import { choiceOf, type ChoiceOptions, type SavedChoice } from "./interface";

export * from "./interface";

/** The website keeps a choice in `localStorage`: it is no secret, and it should outlast the tab, unlike the session. */
export const savedChoice = <Choice extends string>(options: ChoiceOptions<Choice>): SavedChoice<Choice> => ({
  fallback: options.fallback,
  async read() {
    try {
      return choiceOf(options, localStorage.getItem(options.key));
    } catch {
      // Private browsing and blocked storage throw rather than returning null.
      return options.fallback;
    }
  },
  async save(choice) {
    try {
      localStorage.setItem(options.key, choice);
    } catch {
      // Not fatal: the choice only does not survive a reload.
    }
  },
});
