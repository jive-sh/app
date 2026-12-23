import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const { origin, cloud, site, serverCommit } = JSON.parse(await readFile("paired-preview.json", "utf8"));
const { event, sourceCommitSha } = JSON.parse(process.env.JIVE_PIPELINE_CONTEXT);
if (event.type !== "PULL_REQUEST" || origin !== `https://jive-sh--pr-${event.id}-${sourceCommitSha.slice(0, 8)}.expo.app`) {
  throw new Error("The smoke test requires the Expo deployment for this PR head.");
}
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const allowed = new Set([origin, cloud, site]);
  await context.route("**/*", route => allowed.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
  await context.routeWebSocket("**/*", route => {
    if (new URL(route.url()).origin === cloud.replace("https:", "wss:")) route.connectToServer();
    else route.close();
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true,
  } });
  await page.goto(origin + "/login");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByRole("group", { name: "This device", exact: true }).waitFor();
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("group", { name: "This device", exact: true }).waitFor();
  console.log(`Preview passkey registration and sign-in passed: ${origin} against ${cloud} at ${serverCommit}`);
} finally {
  await browser.close();
}
