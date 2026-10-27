import { interfaces } from "effective-modules";
import type { IBindings } from "./bindings/interface";
import type { ISqlDriver } from "./sql/interface";
import type { IKeyValue } from "./kv/interface";
import type { ISecrets } from "./secrets/interface";
import type { ICrypto } from "./crypto/interface";
import type { IDatabase } from "./database/interface";
import type { IAccounts } from "./accounts/interface";
import type { IProjects } from "./projects/interface";
import type { IIntegrations } from "./integrations/interface";
import type { ISessions } from "./sessions/interface";
import type { IChallenges } from "./challenges/interface";
import type { INaming } from "./naming/interface";
import type { ISignInRequests } from "./sign-in-requests/interface";
import type { IWebAuthn } from "./webauthn/interface";

/**
 * Every service the app is built from. The three at the top are the platform boundary — the only
 * modules with more than one implementation, so that the same application code runs on Cloudflare
 * and against an in-process SQLite database in tests.
 */
export enum AppModules {
  Bindings = "Bindings",
  SqlDriver = "SqlDriver",
  KeyValue = "KeyValue",
  Secrets = "Secrets",
  Crypto = "Crypto",
  Database = "Database",
  Accounts = "Accounts",
  Projects = "Projects",
  Integrations = "Integrations",
  Sessions = "Sessions",
  Challenges = "Challenges",
  WebAuthn = "WebAuthn",
  Naming = "Naming",
  SignInRequests = "SignInRequests",
}

export const appModules = interfaces<AppModules, {
  Bindings: IBindings;
  SqlDriver: ISqlDriver;
  KeyValue: IKeyValue;
  Secrets: ISecrets;
  Crypto: ICrypto;
  Database: IDatabase;
  Accounts: IAccounts;
  Projects: IProjects;
  Integrations: IIntegrations;
  Sessions: ISessions;
  Challenges: IChallenges;
  WebAuthn: IWebAuthn;
  Naming: INaming;
  SignInRequests: ISignInRequests;
}>(AppModules);
