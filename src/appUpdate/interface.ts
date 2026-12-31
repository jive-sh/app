import { useEffect } from "react";
import { holds, type HoldKind } from "./holds";

export { finishedChecks } from "./finishedChecks";
export { withoutRestart } from "./holds";
export { getUpdateText, type UpdateStatus } from "./updater";

/** Holds off a restart into a new version while `active` and this component is on the screen. */
export function useHoldRestart(kind: HoldKind, active: boolean): void {
  useEffect(() => {
    if (!active) return () => {};
    const hold = holds.take(kind);
    return () => hold.release();
  }, [kind, active]);
}
