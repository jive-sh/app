import { createContext, useContext } from "react";

/** Brings the field being typed into above the keyboard; given by the page it is on. */
export const RevealContext = createContext<() => void>(() => undefined);
export const useReveal = () => useContext(RevealContext);

/** Where Android's keyboard begins, from the top of the screen; undefined while it is closed. Android draws it over the app. */
export const KeyboardTopContext = createContext<number | undefined>(undefined);
