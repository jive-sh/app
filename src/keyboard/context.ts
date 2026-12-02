import { createContext, useContext } from "react";

/** Brings the field being typed into above the keyboard; given by the page it is on. */
export const RevealContext = createContext<() => void>(() => undefined);
export const useReveal = () => useContext(RevealContext);
