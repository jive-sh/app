import { defaultConfig } from "@tamagui/config/v6";

/** The faces a look can use: the system's own, its serif or its monospace. */
export const FAMILIES = { system: defaultConfig.fonts.body.family, serif: "serif", monospace: "monospace" } as const;
