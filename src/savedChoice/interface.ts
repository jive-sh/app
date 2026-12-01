/** A choice out of a few, kept on this device only. What was saved and is no longer a choice reads as the fallback. */
export interface ChoiceOptions<Choice extends string> {
  readonly key: string;
  readonly choices: ReadonlyArray<Choice>;
  readonly fallback: Choice;
}

export interface SavedChoice<Choice extends string> {
  readonly fallback: Choice;
  read(): Promise<Choice>;
  save(choice: Choice): Promise<void>;
}

export const choiceOf = <Choice extends string>(options: Omit<ChoiceOptions<Choice>, "key">, saved: string | null): Choice =>
  options.choices.find((choice) => choice === saved) ?? options.fallback;
