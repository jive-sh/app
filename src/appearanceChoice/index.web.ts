import { APPEARANCE_CHOICE_KEY, appearanceChoiceOf, type AppearanceChoiceStore } from "./interface";

export * from "./interface";

/** The website keeps the choice in `localStorage`: it is no secret, and it should outlast the tab, unlike the session. */
export const appearanceChoiceStore: AppearanceChoiceStore = {
  async read() {
    try {
      return appearanceChoiceOf(localStorage.getItem(APPEARANCE_CHOICE_KEY));
    } catch {
      // Private browsing and blocked storage throw rather than returning null.
      return "system";
    }
  },
  async save(choice) {
    try {
      localStorage.setItem(APPEARANCE_CHOICE_KEY, choice);
    } catch {
      // Not fatal: the choice only does not survive a reload.
    }
  },
};
