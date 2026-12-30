import { ABSENT } from "../../src/testDoubles/absent";

/** A connected account with both a setup step to do and a long Permissions list, for the website and for Android. Every name is invented. */

export const SETUP_ACCOUNT = "fixture-owner";
export const VERIFY_SSH_KEYS = "Verify SSH keys";
/** The rows of its Setup section. */
export const SETUP_ROWS = ["Sign in to GitHub", "Add the SSH key"];

const permission = (provider: string, resourceType: string, label: string, permissions: ReadonlyArray<string>, neededFor: ReadonlyArray<string>) => ({
  provider,
  resourceType,
  label,
  description: label,
  permissions,
  neededFor,
});
/** As long as a real connector's: "Needed for" takes two lines at a phone's width. */
const PERMISSIONS = [
  permission("git-host", "organization", "Organizations", ["read", "administer"], []),
  permission("git-host", "repository", "Repositories", ["read", "provision", "administer", "write-source"], ["Organization repository", "dependencyUpdates"]),
  permission("git-host", "pull-request", "Pull requests", ["read", "write-source", "comment", "merge"], ["dependencyUpdates"]),
  permission("static-site-host", "site", "Sites", ["publish", "administer"], []),
];
export const PERMISSION_ROWS = PERMISSIONS.map(({ label }) => label);
export const LONGEST_NOTE = "Needed for: Organization repository, dependencyUpdates";

/** What `connectors:groups` answers an owner of the organization. */
export const setupAccountGroups = (organization: string) => ({
  canConnect: true,
  categories: [
    {
      kind: "git-host",
      name: "Git host",
      connectors: [
        {
          mount: "github",
          system: "github",
          name: "GitHub",
          connectHosts: ["app"],
          connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
          resourceTypes: PERMISSIONS.map(({ resourceType }) => resourceType),
          resourcePermissions: PERMISSIONS,
          connections: [
            {
              connectionId: "github:1",
              accountName: SETUP_ACCOUNT,
              resources: ABSENT,
              enabled: PERMISSIONS.filter(({ resourceType }) => resourceType !== "pull-request"),
              usedBy: ["Organization repository"],
              status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
              setup: [
                {
                  _tag: "OrganizationSshKey",
                  step: "sshKey",
                  keyTitle: `Jive - ${organization}`,
                  instructions: `Add ${organization}'s SSH public key to your GitHub account twice — once as an Authentication Key and once as a Signing Key — using the title "Jive - ${organization}" for both.`,
                  url: "https://github.com/settings/ssh/new",
                  sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyForTestsOnlyNobodyHoldsItsSecret00 jive.sh",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
