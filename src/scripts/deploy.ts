import { Effect, Option } from "effect";
import { ensureNpm, planNpmRelease, publishPackage, releaseDistTag, releaseVersion } from "jive-abstract-library";
import { resolve } from "node:path";
import { hostnames, readAppManifest } from "./app-config";
import { CloudflareAccessError, verifyDomainAccess } from "./cloudflare-access";
import { cloudflareCredential, wranglerEnv } from "./cloudflare-credential";
import { CloudflareResourceError, ensureResources } from "./cloudflare-resources";
import { writeDeployConfig } from "./deploy-config";
import { spawnSync } from "node:child_process";
import { CLIENT_PACKAGE_DIR, CLIENT_PACKAGE_SUFFIX, OUTDIR } from "./constants";
import { withNpmAuth } from "./npm-auth";

/**
 * Applies this environment's Cloudflare resources, then publishes the client package describing the
 * API those resources now serve. Resources first: a client published ahead of its service describes
 * an API that does not exist yet. A client version already on npm, as after a push without a version
 * bump, is left as it is: the Worker still deploys, and callers keep using that client.
 */

const environment = process.env["JIVE_DEPLOY_ENVIRONMENT"];
if (!environment) {
  console.error("JIVE_DEPLOY_ENVIRONMENT is not set — it names the deploy target, e.g. latest");
  process.exit(1);
}

const context = process.env["JIVE_PIPELINE_CONTEXT"];
const sourceCommitSha = context ? (JSON.parse(context).sourceCommitSha as string) : "";

const rootDir = process.cwd();
const manifest = await readAppManifest(rootDir);
/**
 * The template treats `latest` as the stable channel and prereleases everything else, so a deploy to an
 * environment named `Production` would publish `0.1.0-Production`. The environment names the deployment
 * target; this names the release channel, and for this app's production target they are the same thing.
 */
const channel = environment.toLowerCase() === "production" ? "latest" : environment;
const version = releaseVersion(manifest.version, channel, sourceCommitSha);
const distTag = releaseDistTag(channel, sourceCommitSha);
const domains = manifest.config.domains;

console.error(`Deploying ${manifest.name} to environment "${environment}"`);
console.error(`Commit ${sourceCommitSha.slice(0, 8) || "unknown"}, version ${version}`);
console.error(`Website ${domains.website}, API ${domains.api}${domains.website === domains.api ? " (same origin)" : ""}`);

// Before anything is created: the credentials this deploy runs under must be able to configure the names it
// is going to claim. Failing here costs nothing; failing after the Worker exists leaves a deployment that is
// live and unreachable.
const credential = await cloudflareCredential();
if (credential === undefined) {
  console.error("No Cloudflare credential. Set CLOUDFLARE_API_TOKEN, or run `wrangler login` to deploy locally.");
  process.exit(1);
}
const cloudflareToken = credential.token;
console.error(`Authenticating with ${credential.source === "api-token" ? "CLOUDFLARE_API_TOKEN" : "your wrangler login"}`);

const workerName = String(manifest.name).replace(/^@/, "").replace(/[^a-z0-9-]/gi, "-");
let accountId: string;
let zoneName: string;
try {
  const access = await verifyDomainAccess({
    token: cloudflareToken,
    hostnames: hostnames(domains),
    isApiToken: credential.source === "api-token",
  });
  for (const domain of access) {
    console.error(`  ${domain.hostname} → zone ${domain.zone.name} on account ${domain.zone.account.name}`);
  }
  // Taken from the zone rather than configured: the account that owns the domains is by definition the one
  // the Worker has to live in, so a second setting could only ever disagree with it.
  accountId = access[0]!.zone.account.id;
  zoneName = access[0]!.zone.name;
} catch (cause) {
  console.error(`✗ ${cause instanceof CloudflareAccessError ? cause.message : String(cause)}`);
  process.exit(1);
}

let resources: Awaited<ReturnType<typeof ensureResources>>;
try {
  resources = await ensureResources({
    token: cloudflareToken,
    accountId,
    databaseName: `${workerName}-db`,
    namespaceTitle: `${workerName}-ephemeral`,
  });
  for (const made of resources.created) console.error(`  created ${made}`);
  console.error(`  D1 ${resources.d1DatabaseId}, KV ${resources.kvNamespaceId}`);
} catch (cause) {
  console.error(`✗ ${cause instanceof CloudflareResourceError ? cause.message : String(cause)}`);
  process.exit(1);
}

const deployConfig = await writeDeployConfig({
  rootDir,
  workerName,
  environment,
  domains,
  d1DatabaseId: resources.d1DatabaseId,
  kvNamespaceId: resources.kvNamespaceId,
  zoneName,
});

const wrangler = (args: ReadonlyArray<string>, input?: string): number => {
  const result = spawnSync("bunx", ["wrangler", ...args], {
    stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
    cwd: rootDir,
    env: wranglerEnv(credential, accountId),
    ...(input === undefined ? {} : { input }),
  });
  return result.status ?? 1;
};

console.error("Deploying the Worker");
if (wrangler(["deploy", "--config", deployConfig]) !== 0) {
  console.error("✗ wrangler deploy failed");
  process.exit(1);
}

/**
 * The sealing key: created on first deploy, never replaced, never passed through CI configuration.
 *
 * Generated here rather than set by hand because a deployment that needs a person to run a command is a
 * deployment that is sometimes half-done. It is written as a Worker secret, so it does not sit beside the
 * ciphertext it protects — a D1 dump alone does not open a stored credential.
 *
 * The one unsafe outcome is regenerating over a key already in use, which would make every stored credential
 * unopenable. So absence has to be proven, not assumed: if the secret list cannot be read for any reason, the
 * deploy stops rather than treating that as "not set". Rotation is a separate, deliberate act — `key_version`
 * on each row exists so a version 2 can be introduced without rewriting version 1's rows.
 */
console.error("Checking CONNECTION_KEY");
const listed = spawnSync("bunx", ["wrangler", "secret", "list", "--config", deployConfig], {
  cwd: rootDir,
  env: wranglerEnv(credential, accountId),
  encoding: "utf-8",
});
if (listed.status !== 0) {
  console.error("✗ could not read this Worker's secrets, so whether CONNECTION_KEY exists is unknown.");
  console.error("  Stopping rather than risk replacing a key that every stored credential depends on.");
  console.error(String(listed.stderr ?? "").trim());
  process.exit(1);
}

if (String(listed.stdout).includes("CONNECTION_KEY")) {
  console.error("  CONNECTION_KEY already set, leaving it alone");
} else {
  // Version 1, matching what `Secrets.connectionKey` parses and what `key_version` records on each row.
  const key = `1:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
  console.error("  CONNECTION_KEY is not set — generating one");
  if (wrangler(["secret", "put", "CONNECTION_KEY", "--config", deployConfig], `${key}\n`) !== 0) {
    console.error("✗ could not set CONNECTION_KEY — the Worker is deployed but cannot open stored credentials");
    process.exit(1);
  }
  console.error("  CONNECTION_KEY created. It exists only on this Worker; there is no copy to recover from.");
}

console.error(`Deployed https://${domains.website}`);

const clientName = `${manifest.name}${CLIENT_PACKAGE_SUFFIX}`;
const clientPlan = await Effect.runPromise(Effect.result(planNpmRelease({ name: clientName, version, registry: Option.none() })));
if (clientPlan._tag === "Failure") {
  console.error(`✗ ${clientPlan.failure}`);
  process.exit(1);
}
if (!clientPlan.success.deploy) {
  console.error(`Not publishing ${clientName}@${version}: it is already on npm, and callers keep using it`);
  process.exit(0);
}

const npmToken = process.env["NPM_TOKEN"];
if (!npmToken) {
  console.error("NPM_TOKEN is not set — it is what authenticates the client package publish");
  process.exit(1);
}

const publish = ensureNpm().pipe(
  Effect.tap((npmVersion) => Effect.log(`Installing npm ${npmVersion}`)),
  Effect.flatMap(() => publishPackage({
    packageDir: resolve(rootDir, OUTDIR, CLIENT_PACKAGE_DIR),
    outDir: resolve(rootDir, OUTDIR),
    version,
    distTag,
    // The client is published with NPM_TOKEN; this app does not provision its packages through a Jive server.
    provisionWithJive: Option.none(),
  })),
);

const result = await withNpmAuth(
  { rootDir, token: npmToken },
  () => Effect.runPromise(Effect.result(publish)),
);
if (result._tag === "Failure") {
  console.error(`✗ ${result.failure}`);
  process.exit(1);
}

console.error(`Deployed ${clientName}@${version}`);
