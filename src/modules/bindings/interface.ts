import type { EffectGen } from "effective-modules";
import type { WorkerEnv } from "../../bindings";

/**
 * The deployment's bindings and secrets, as one value. This is the only module that knows how the
 * runtime hands them over, so every other implementation takes them from here rather than reaching
 * for a global — which is also what lets tests substitute a local database for D1 without any
 * application code noticing.
 */
export interface IBindings {
  env(): EffectGen<WorkerEnv, never>;
}
