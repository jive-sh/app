/**
 * Which page of the home screen is open: the Accounts tab, or the Organizations tab with nothing chosen yet, one
 * organization, or the form for a new one. On the website it is the address, so a link opens it:
 *
 * - `/` is Accounts;
 * - `/organizations` is Organizations with nothing chosen;
 * - `/organizations?name=<name>` is that organization;
 * - `/organizations/new` is the new-organization form.
 *
 * The name is a query value, never a path segment, so an organization named "new" still has an address of its own.
 */
export type Place =
  | { readonly page: "accounts" }
  | { readonly page: "organizations" }
  | { readonly page: "organization"; readonly name: string }
  | { readonly page: "newOrganization" };

export type Tab = "accounts" | "organizations";

export const tabOf = (place: Place): Tab => place.page === "accounts" ? "accounts" : "organizations";

const ORGANIZATIONS_PATH = "/organizations";
const NEW_ORGANIZATION_PATH = "/organizations/new";

/** The place an address names; any other path (`/`, `/login`) is Accounts. Parsed by hand, as `signInRequestLink/parse.ts` explains. */
export function placeOfUrl(href: string): Place {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?(?:\?([^#]*))?/i.exec(href);
  const path = match?.[1] ?? "/";
  if (path === NEW_ORGANIZATION_PATH) return { page: "newOrganization" };
  if (path !== ORGANIZATIONS_PATH) return { page: "accounts" };
  const name = (match?.[2] ?? "").split("&").flatMap((pair) => {
    const [key = "", value = ""] = pair.split("=");
    return decodeURIComponent(key) === "name" ? [decodeURIComponent(value.replaceAll("+", " "))] : [];
  })[0];
  return name === undefined || name === "" ? { page: "organizations" } : { page: "organization", name };
}

export function pathOfPlace(place: Place): string {
  switch (place.page) {
    case "accounts": return "/";
    case "organizations": return ORGANIZATIONS_PATH;
    case "organization": return `${ORGANIZATIONS_PATH}?name=${encodeURIComponent(place.name)}`;
    case "newOrganization": return NEW_ORGANIZATION_PATH;
  }
}
