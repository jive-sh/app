import type { ReactNode } from "react";

/** What can be drawn inside a component. Nothing at all is `<></>`. */
export type Content = NonNullable<ReactNode>;
