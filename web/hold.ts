import type {
  MouseEvent as ReactMouseEvent,
  TouchEvent as ReactTouchEvent,
} from "react";

// A sync can render a new set of React handlers between touchstart and
// touchend. Keep the complete gesture on the element that received the press.
let active:
  | { target: HTMLElement; cancel: () => void; fire: () => void }
  | undefined;
export function hold(open: (target: HTMLElement) => void) {
  return {
    onContextMenu(e: ReactMouseEvent) {
      e.preventDefault();
      const target = e.currentTarget as HTMLElement;
      if (active?.target === target) active.fire();
      else {
        active?.cancel();
        open(target);
      }
    },
    onTouchStart(e: ReactTouchEvent) {
      active?.cancel();
      if (e.touches?.length > 1) return;
      const target = e.currentTarget as HTMLElement;
      const origin = e.touches?.[0];
      const pressedAt = target.getBoundingClientRect();
      const scope = new AbortController();
      const listeners = { capture: true, signal: scope.signal };
      let fired = false;
      function cancel() {
        clearTimeout(timer);
        scope.abort();
        if (active?.cancel === cancel) active = undefined;
      }
      function fire() {
        if (fired || scope.signal.aborted) return;
        if (!target.isConnected || document.hidden) return cancel();
        fired = true;
        clearTimeout(timer);
        open(target);
      }
      const timer = window.setTimeout(fire, 500);
      active = { target, cancel, fire };
      target.addEventListener(
        "touchmove",
        (e) => {
          const point = e.touches?.[0];
          if (
            point &&
            origin &&
            e.touches.length === 1 &&
            Math.hypot(
              point.clientX - origin.clientX,
              point.clientY - origin.clientY,
            ) < 8
          )
            return;
          if (!fired) cancel();
        },
        { ...listeners, passive: true },
      );
      target.addEventListener("touchcancel", cancel, listeners);
      target.addEventListener(
        "touchend",
        (e) => {
          // In particular, holding Send must never also send a normal post.
          if (fired && e.cancelable) e.preventDefault();
          cancel();
        },
        { ...listeners, passive: false },
      );
      window.addEventListener("pagehide", cancel, listeners);
      window.addEventListener("blur", cancel, { signal: scope.signal });
      document.addEventListener("visibilitychange", cancel, listeners);
      window.addEventListener(
        "scroll",
        (event) => {
          const element = event.target;
          if (fired || !(element instanceof Node) || !element.contains(target))
            return;
          // WebKit can deliver a scroll event from a completed movement
          // after a new press has started. Compare the actual positions.
          const now = target.getBoundingClientRect();
          if (Math.hypot(now.x - pressedAt.x, now.y - pressedAt.y) >= 8)
            cancel();
        },
        { ...listeners, passive: true },
      );
    },
  };
}
