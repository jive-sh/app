import { convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";

/** @jive-sh/server; its address comes from the published client, so it has one source, the server's own deploy. */
export const server = new ConvexHttpClient(convexUrl);
