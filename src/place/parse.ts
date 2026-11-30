/**
 * Which page of the home screen is open: under Account, Linked Devices, Keychain or Preferences; under Organizations, the first
 * organization, a named one, or the form for a new one. On the website it is the address, so a link opens it:
 *
 * - `/` is Account, Linked Devices;
 * - `/keychain` is Account, Keychain;
 * - `/preferences` is Account, Preferences;
 * - `/organizations` is Organizations, showing the first one;
 * - `/organizations?name=<name>` is that organization;
 * - `/organizations/new` is the new-organization form.
 *
 * The name is a query value, never a path segment, so an organization named "new" still has an address of its own.
 */
export type AccountPlace = { readonly page: "linkedDevices" } | { readonly page: "keychain" } | { readonly page: "preferences" };

export type OrganizationsPlace =
  | { readonly page: "organizations" }
  | { readonly page: "organization"; readonly name: string }
  | { readonly page: "newOrganization" };

export type Place = AccountPlace | OrganizationsPlace;

export const isAccountPlace = (place: Place): place is AccountPlace => place.page === "linkedDevices" || place.page === "keychain" || place.page === "preferences";

const KEYCHAIN_PATH = "/keychain";
const PREFERENCES_PATH = "/preferences";
const ORGANIZATIONS_PATH = "/organizations";
const NEW_ORGANIZATION_PATH = "/organizations/new";

/** The place an address names; any other path (`/`, `/login`) is Linked Devices. Parsed by hand, as `signInRequestLink/parse.ts` explains. */
export function placeOfUrl(href: string): Place {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?(?:\?([^#]*))?/i.exec(href);
  const path = match?.[1] ?? "/";
  if (path === KEYCHAIN_PATH) return { page: "keychain" };
  if (path === PREFERENCES_PATH) return { page: "preferences" };
  if (path === NEW_ORGANIZATION_PATH) return { page: "newOrganization" };
  if (path !== ORGANIZATIONS_PATH) return { page: "linkedDevices" };
  const name = (match?.[2] ?? "").split("&").flatMap((pair) => {
    const [key = "", value = ""] = pair.split("=");
    return decodeURIComponent(key) === "name" ? [decodeURIComponent(value.replaceAll("+", " "))] : [];
  })[0];
  return name === undefined || name === "" ? { page: "organizations" } : { page: "organization", name };
}

export function pathOfPlace(place: Place): string {
  switch (place.page) {
    case "linkedDevices": return "/";
    case "keychain": return KEYCHAIN_PATH;
    case "preferences": return PREFERENCES_PATH;
    case "organizations": return ORGANIZATIONS_PATH;
    case "organization": return `${ORGANIZATIONS_PATH}?name=${encodeURIComponent(place.name)}`;
    case "newOrganization": return NEW_ORGANIZATION_PATH;
  }
}
