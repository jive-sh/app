import { implementing, type EffectGen } from "effective-modules";
import { env } from "cloudflare:workers";
import type { WorkerEnv } from "../../bindings";
import { appModules } from "../index";
import type { IBindings } from "./interface";

/**
 * Bindings as Cloudflare provides them. `cloudflare:workers` exposes the environment ambiently,
 * which avoids threading `env` from `fetch` through every layer — the isolate's bindings do not
 * change between requests, so there is nothing per-request to carry.
 */
export class CloudflareBindingsImpl extends implementing(appModules.Bindings) implements IBindings {
  *env(): EffectGen<WorkerEnv, never> {
    return env as unknown as WorkerEnv;
  }
}
