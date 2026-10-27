import { Layer } from "effect";
import { accountHandlers } from "./handlers/account";
import { authHandlers } from "./handlers/auth";
import { healthHandlers } from "./handlers/health";
import { integrationHandlers } from "./handlers/integrations";
import { projectHandlers } from "./handlers/projects";
import { sessionHandlers } from "./handlers/sessions";
import { signInRequestHandlers } from "./handlers/sign-in-requests";
import { stepUpHandlers } from "./handlers/step-up";
import { systemTypeHandlers } from "./handlers/system-types";
import { authenticatedLayer } from "./middleware";

export * from "./contract";

/**
 * Everything the API needs to serve, short of the modules the handlers call. The Worker entry provides
 * those, which is what keeps this file free of any knowledge of Cloudflare.
 */
export const layer = Layer.mergeAll(
  healthHandlers,
  authHandlers,
  signInRequestHandlers,
  stepUpHandlers,
  accountHandlers,
  projectHandlers,
  systemTypeHandlers,
  integrationHandlers,
  sessionHandlers,
).pipe(Layer.provideMerge(authenticatedLayer));
