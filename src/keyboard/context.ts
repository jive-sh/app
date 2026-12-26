import { Option } from "effect";
import { createContext, useContext } from "react";

/** Brings the field being typed into above the keyboard; given by the page it is on. */
export const RevealContext = createContext<() => void>(() => {});
export const useReveal = () => useContext(RevealContext);

/** Where Android's keyboard begins, from the top of the screen; none while it is closed. Android draws it over the app. */
export const KeyboardTopContext = createContext(Option.none<number>());
