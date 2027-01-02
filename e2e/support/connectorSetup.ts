import { ABSENT } from "../../src/testDoubles/absent";

/**
 * Connected accounts sharing a display name and connection type with distinct canonical IDs, one with a setup step to do
 * and a long Permissions list, for the website and for Android. Every name is invented.
 */

export const SETUP_ACCOUNT = "fixture-owner";
export const SETUP_ACCOUNT_ID = "acct.1";
export const SECOND_ACCOUNT_ID = "acct.2";
export const CONNECTION_TYPE = "Device code";
export const SETUP_ACCOUNT_ROW = `Open GitHub ${SETUP_ACCOUNT}, ${CONNECTION_TYPE}, ${SETUP_ACCOUNT_ID}`;
export const SECOND_ACCOUNT_ROW = `Open GitHub ${SETUP_ACCOUNT}, ${CONNECTION_TYPE}, ${SECOND_ACCOUNT_ID}`;
export const VERIFY_SSH_KEYS = "Verify SSH keys";

interface SshKeySetupFixture {
  readonly _tag: "OrganizationSshKey";
  readonly step: "sshKey";
  readonly keyTitle: string;
  readonly instructions: string;
  readonly url: string;
  readonly sshPublicKey: string;
}

const NO_SETUP: ReadonlyArray<SshKeySetupFixture> = [];
const NO_USED_BY: ReadonlyArray<string> = [];
const sshKeySetup = (organization: string): ReadonlyArray<SshKeySetupFixture> => [
  {
    _tag: "OrganizationSshKey",
    step: "sshKey",
    keyTitle: `Jive - ${organization}`,
    instructions: `Add ${organization}'s SSH public key to your GitHub account twice — once as an Authentication Key and once as a Signing Key — using the title "Jive - ${organization}" for both.`,
    url: "https://github.com/settings/ssh/new",
    sshPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyForTestsOnlyNobodyHoldsItsSecret00 jive.sh",
  },
];

const permission = (provider: string, resourceType: string, label: string, permissions: ReadonlyArray<string>, neededFor: ReadonlyArray<string>) => ({
  provider,
  resourceType,
  label,
  description: label,
  permissions,
  neededFor,
});
/** As long as a real connector's: "Needed by" items fill multiple lines at a phone's width. */
const PERMISSIONS = [
  permission("git-host", "organization", "Organizations", ["read", "administer"], []),
  permission("git-host", "repository", "Repositories", ["read", "provision", "administer", "write-source"], ["Organization repository", "dependencyUpdates"]),
  permission("git-host", "pull-request", "Pull requests", ["read", "write-source", "comment", "merge"], ["dependencyUpdates"]),
  permission("static-site-host", "site", "Sites", ["publish", "administer"], []),
];
export const PERMISSION_ROWS = PERMISSIONS.map(({ label }) => label);
export const LONGEST_NOTE = "Organization repository";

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
              canonicalId: SETUP_ACCOUNT_ID,
              accountName: SETUP_ACCOUNT,
              resources: ABSENT,
              enabled: PERMISSIONS.filter(({ resourceType }) => resourceType !== "pull-request"),
              usedBy: ["Organization repository"],
              status: { _tag: "SetupIncomplete", missing: ["sshKey"] },
              setup: sshKeySetup(organization),
            },
            {
              connectionId: "github:2",
              canonicalId: SECOND_ACCOUNT_ID,
              accountName: SETUP_ACCOUNT,
              resources: ABSENT,
              enabled: PERMISSIONS.filter(({ resourceType }) => resourceType === "repository"),
              usedBy: NO_USED_BY,
              status: { _tag: "Connected" },
              setup: NO_SETUP,
            },
          ],
        },
      ],
    },
  ],
});
