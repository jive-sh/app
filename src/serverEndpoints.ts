import { convexSiteUrl as releasedSite, convexUrl as releasedCloud } from "@jive-sh/server-client";

const preview = process.env.EXPO_PUBLIC_JIVE_PREVIEW === "yes";
const origin = typeof window === "undefined" ? undefined : window.location?.origin;
const previewHost = origin?.startsWith("https://jive-sh--pr-");
const cloud = process.env.EXPO_PUBLIC_PAIRED_CLOUD;
const site = process.env.EXPO_PUBLIC_PAIRED_SITE;

if (preview || previewHost) {
  if (!preview || !previewHost || origin !== process.env.EXPO_PUBLIC_PAIRED_ORIGIN ||
      !cloud || !site || cloud === releasedCloud || site === releasedSite) {
    throw new Error("This preview has no matching sign-in server.");
  }
}

export const convexUrl = preview ? cloud! : releasedCloud;
export const convexSiteUrl = preview ? site! : releasedSite;
