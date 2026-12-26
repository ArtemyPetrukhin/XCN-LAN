import { useLayoutEffect } from "react";

export function useResultPosition(selected: number | undefined, key: unknown) {
  useLayoutEffect(() => {
    if (!selected) return;
    const item = document.getElementById("m" + selected);
    const viewport = item?.closest<HTMLElement>(".messages");
    if (!item || !viewport) return;
    item.scrollIntoView({ block: "center" });
    const frame = requestAnimationFrame(() => {
      item.scrollIntoView({ block: "center" });
    });
    // The virtual keyboard (or split view) can shrink the viewport after the
    // selected result has been scrolled into place. Ignore content-only changes.
    let width = viewport.clientWidth,
      height = viewport.clientHeight;
    let visible = true;
    const remember = () => {
      if (viewport.clientWidth !== width || viewport.clientHeight !== height)
        return;
      const area = viewport.getBoundingClientRect(),
        hit = item.getBoundingClientRect();
      visible = hit.bottom > area.top && hit.top < area.bottom;
    };
    const observer = new ResizeObserver(() => {
      if (viewport.clientWidth === width && viewport.clientHeight === height)
        return;
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      if (visible) item.scrollIntoView({ block: "center" });
    });
    observer.observe(viewport);
    viewport.addEventListener("scroll", remember);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener("scroll", remember);
    };
  }, [selected, key]);
}
