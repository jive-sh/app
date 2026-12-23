import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { useCallback, useEffect, useRef } from "react";

type Pan = Parameters<DiagramPanGroup["add"]>[0];
export type PanDelta = Parameters<Pan>[0];

/** Each Expo WebView has its own JS runtime. Only pan deltas cross the bridge, never the group's callbacks. */
export function usePanRelay({ group, send }: { group?: DiagramPanGroup; send: Pan }) {
  const latest = useRef(send);
  latest.current = send;
  const forward = useCallback<Pan>(delta => latest.current(delta), []);
  useEffect(() => {
    if (!group) return;
    group.add(forward);
    return () => { group.delete(forward); };
  }, [group, forward]);
  return useCallback<Pan>(delta => {
    if (group) for (const follow of group) if (follow !== forward) follow(delta);
  }, [group, forward]);
}
