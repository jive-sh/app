/** One row under a connector: a resource it holds, or the word for none. */
export interface ResourceRow {
  /** Unique among the rows of its connector. */
  readonly key: string;
  readonly value?: string;
  /** A dim line under it. */
  readonly detail?: string;
}

/** A connector as the page draws it: every kind is drawn the same way, from this. */
export interface ConnectorGroup {
  readonly name: string;
  readonly state: string;
  readonly rows: ReadonlyArray<ResourceRow>;
}

/** Connected or not, in a shape and in words, so neither rests on colour. */
export const stateText = ({ connected, yes, no }: { readonly connected: boolean; readonly yes: string; readonly no: string }): string => connected ? `● ${yes}` : `○ ${no}`;

/** The rows of a connector holding nothing: None while it is connected, and nothing once it isn't, which its state says. */
export const noneRows = (connected: boolean): ReadonlyArray<ResourceRow> => connected ? [{ key: "none", detail: "None" }] : [];
