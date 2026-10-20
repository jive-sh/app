import { migratedLayer } from "./modules";
import { CloudflareBindingsImpl } from "../modules/bindings/impl-cloudflare";

/**
 * The application as it runs on Cloudflare. This is the only file in `src` that reaches the Workers
 * runtime, so everything else — including the tests — is portable by construction.
 */
export const cloudflareLayer = migratedLayer(CloudflareBindingsImpl.Layer);
