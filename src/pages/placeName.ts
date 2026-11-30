export interface ReportedPlace {
  readonly city?: string;
  readonly region?: string;
  readonly countryCode?: string;
}

/** `Toronto, Ontario, CA`, or nothing when the server placed the address no closer than coordinates. */
export const placeNameOf = (location: ReportedPlace): string | undefined => {
  const parts = [location.city, location.region, location.countryCode].filter((part): part is string => part !== undefined && part.trim() !== "");
  return parts.length === 0 ? undefined : parts.join(", ");
};
