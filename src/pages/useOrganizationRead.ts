import { useEffect, useState } from "react";
import { failureOf } from "../problem";

export type OrganizationRead<Answer> =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly answer: Answer; readonly at: number }
  | { readonly status: "failed"; readonly message: string };

/** Asks the server once, when the tab that shows the answer opens. */
export function useOrganizationRead<Answer>({ name, read }: { readonly name: string; readonly read: (name: string) => Promise<Answer> }): OrganizationRead<Answer> {
  const [state, setState] = useState<OrganizationRead<Answer>>({ status: "loading" });
  useEffect(() => {
    let current = true;
    read(name).then(
      (answer) => { if (current) setState({ status: "shown", answer, at: Date.now() }); },
      (cause: unknown) => { if (current) setState({ status: "failed", message: failureOf(cause) }); },
    );
    return () => { current = false; };
  }, [name, read]);
  return state;
}
