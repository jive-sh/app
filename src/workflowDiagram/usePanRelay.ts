import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { Option } from "effect";
import { useCallback, useEffect, useRef } from "react";

type Pan = Parameters<DiagramPanGroup["add"]>[0];
export type PanDelta = Parameters<Pan>[0];

/** Each Expo WebView has its own JS runtime. Only pan deltas cross the bridge, never the group's callbacks. */
export function usePanRelay({ maybeGroup, send }: { readonly maybeGroup: Option.Option<DiagramPanGroup>; readonly send: Pan }) {
  const latest = useRef(send);
  latest.current = send;
  const forward = useCallback<Pan>((delta) => latest.current(delta), []);
  useEffect(() => {
    if (Option.isNone(maybeGroup)) return () => {};
    const group = maybeGroup.value;
    group.add(forward);
    return () => {
      group.delete(forward);
    };
  }, [maybeGroup, forward]);
  return useCallback<Pan>(
    (delta) => {
      if (Option.isSome(maybeGroup)) for (const follow of maybeGroup.value) if (follow !== forward) follow(delta);
    },
    [maybeGroup, forward],
  );
}
