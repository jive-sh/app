/** The browser's own UUIDs, from its secure random source. */
export const randomUuid = (): string => crypto.randomUUID();
