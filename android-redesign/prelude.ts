// Copy B only: API calls are answered here, in memory, and the app starts signed in. Nothing reaches a network.
const now = Date.now();
const answers: Record<string, unknown> = {
  "accounts:me": { username: "android-simple", createdAt: now, passkeys: [{ credentialId: "c", createdAt: now }] },
  "ssh:publicKey": { publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAndroidSimpleTestKeyAndroidSimpleTest android-simple@jive.sh" },
  "machines:list": [
    { machineId: "m", name: "agenticloud", osName: "agenticloud", keyName: "bygone-resolute-puma", trusted: true, lastSignedInAt: now, location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 43.7, longitude: -79.4 } },
    { machineId: "n", name: "A laptop with a long name from its OS", osName: "x", keyName: "charm-cedar-slice", trusted: false, lastSignedInAt: now - 86400000 },
  ],
  "approvalDevices:list": [],
  "organizations:list": [
    { name: "open-empires", codeRepositories: [{ owner: "open-empires", name: "open-empires-organization" }], convexServer: { hosting: "managed", url: "https://colorful-crane-140.convex.cloud" } },
    { name: "a-self-hosted-one", codeRepositories: [], convexServer: { hosting: "selfHosted", url: "https://convex.example.com" } },
    { name: "jive-sh", codeRepositories: [{ owner: "jive-sh", name: "server" }], convexServer: { hosting: "managed", url: "https://fiery-rat-314.convex.cloud" } },
  ],
  "organizations:usage": [],
  "signInRequests:describe": { status: "pending", expiresAt: now + 600000, callers: [{ programs: ["launchd", "agenticloud-connect", "jive login"] }], machine: { name: "Layout MacBook Pro", osName: "Layout MacBook Pro", keyName: "charm-cedar-slice", keyStorage: "file", trusted: false }, ipAddress: "203.0.113.7", location: { city: "Toronto", region: "Ontario", countryCode: "CA", latitude: 43.7, longitude: -79.4 } },
};
globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const path = String((JSON.parse(String(init?.body ?? "{}")) as { path?: string }).path ?? "").replace(".js", "");
  return new Response(JSON.stringify(path in answers ? { status: "success", value: answers[path], logLines: [] } : { status: "error", errorMessage: `android-simple has no answer for ${path}`, logLines: [] }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
