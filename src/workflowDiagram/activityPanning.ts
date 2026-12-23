import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";

/** Apply only the distance moved, since versions may differ in size. A follower's scroll event must not echo. */
export function linkActivityPanning({ scroller, group }: { readonly scroller: HTMLElement; readonly group: DiagramPanGroup }) {
  let left = scroller.scrollLeft;
  let top = scroller.scrollTop;
  const remember = () => {
    left = scroller.scrollLeft;
    top = scroller.scrollTop;
  };
  const follow = ({ dx, dy }: { dx: number; dy: number }) => {
    scroller.scrollBy(-dx, -dy);
    remember();
  };
  const share = () => {
    // The inspection view reports how far the content moved, opposite the scrollbar.
    const dx = left - scroller.scrollLeft;
    const dy = top - scroller.scrollTop;
    remember();
    if (dx === 0 && dy === 0) return;
    for (const pan of group) if (pan !== follow) pan({ dx, dy });
  };
  // Each layout centres its own start. Only share movement after the renderer replaces the graph.
  const layout = new MutationObserver(remember);
  layout.observe(scroller, { childList: true });
  group.add(follow);
  scroller.addEventListener("scroll", share);
  return () => {
    layout.disconnect();
    scroller.removeEventListener("scroll", share);
    group.delete(follow);
  };
}
