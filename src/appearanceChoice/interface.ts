/**
 * Which theme the person chose on the account page: the phone's or browser's own (`system`, the default), or always
 * light or always dark. It is kept on this device only, in the platform keystore in the app (`index.ts`) and in
 * `localStorage` on the website (`index.web.ts`).
 */
export type AppearanceChoice = "system" | "light" | "dark";

export const APPEARANCE_CHOICES: ReadonlyArray<AppearanceChoice> = ["system", "light", "dark"];

export interface AppearanceChoiceStore {
  /** The saved choice, or `system` when none was saved or what was saved is not a choice. */
  read(): Promise<AppearanceChoice>;
  save(choice: AppearanceChoice): Promise<void>;
}

export const appearanceChoiceOf = (saved: string | null): AppearanceChoice =>
  APPEARANCE_CHOICES.find((choice) => choice === saved) ?? "system";

export const APPEARANCE_CHOICE_KEY = "jive.appearance";
