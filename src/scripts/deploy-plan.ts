import { hostnames, readAppManifest } from "./app-config";

/**
 * Plans a deploy to the URL this environment will be reachable at, which the pipeline attaches to the GitHub
 * deployment before the deploy runs. Every run deploys the app, so the plan always deploys. The website is
 * what a person opens, so that is the URL — not the API host, even when the two differ.
 */
const environment = process.env["JIVE_DEPLOY_ENVIRONMENT"];
if (!environment) {
  console.error("JIVE_DEPLOY_ENVIRONMENT is not set — it names the deploy target, e.g. Production");
  process.exit(1);
}

const { config } = await readAppManifest(process.cwd());
console.error(`Resolving ${environment}: ${hostnames(config.domains).join(", ")}`);
// Only the plan goes to stdout; the pipeline parses this line.
console.log(JSON.stringify({ deploy: true, url: `https://${config.domains.website}` }));
