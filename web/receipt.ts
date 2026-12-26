import { useCallback, useLayoutEffect, useRef } from "react";
import { client as c } from "./client";
import { readPosition } from "./chatAlerts";
import { viewerVisible, whenViewerCloses } from "./viewer";

// Resize, scroll and focus often report the same visible row in one frame.
// Keep one attempt active per target and re-check visibility on every retry.
export function watchReceipt(room: string, candidate: () => number) {
  const generation = c.generation,
    device = c.device;
  let alive = true,
    pending = false,
    attempts = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const current = () =>
    alive &&
    c.generation === generation &&
    c.device === device &&
    c.connected &&
    !c.pageSuspended &&
    c.room === room;
  const read = () => {
    if (
      pending ||
      retry !== undefined ||
      !current() ||
      document.hidden ||
      !document.hasFocus() ||
      viewerVisible()
    )
      return;
    const seq = candidate();
    if (!seq) return;
    pending = true;
    void c.api("ack", { room, seq, read: true }).then(
      () => {
        if (current()) void c.sync();
      },
      (error) => {
        if (!current() || (error?.code >= 400 && error.code < 500)) return;
        pending = false;
        if (attempts >= 3) return;
        retry = setTimeout(
          () => {
            retry = undefined;
            read();
          },
          400 * 2 ** attempts++,
        );
      },
    );
  };
  return {
    read,
    stop: () => {
      alive = false;
      clearTimeout(retry);
    },
  };
}

export function useTailReceipt(
  room: string,
  thread: number,
  seq: number,
  atEnd: { current: boolean },
) {
  const online = c.connected,
    generation = c.generation;
  const signal = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!online || !seq) return;
    const receipt = watchReceipt(room, () => {
      const chat = c.chat(room);
      if (
        !chat ||
        !atEnd.current ||
        seq <= readPosition(chat, thread) ||
        (!thread && chat.lastUnread)
      )
        return 0;
      const el = document.getElementById("m" + seq);
      const box = el?.closest<HTMLElement>(".messages");
      if (!el || !box) return 0;
      const rect = el.getBoundingClientRect(),
        view = box.getBoundingClientRect();
      return view.height > 0 &&
        rect.height > 0 &&
        rect.bottom > view.top &&
        rect.top < view.bottom
        ? seq
        : 0;
    });
    signal.current = receipt.read;
    const stop = whenViewerCloses(receipt.read);
    window.addEventListener("focus", receipt.read);
    document.addEventListener("visibilitychange", receipt.read);
    const ready = requestAnimationFrame(receipt.read);
    return () => {
      signal.current = undefined;
      receipt.stop();
      cancelAnimationFrame(ready);
      stop();
      window.removeEventListener("focus", receipt.read);
      document.removeEventListener("visibilitychange", receipt.read);
    };
  }, [room, thread, seq, online, generation, atEnd]);
  return useCallback(() => signal.current?.(), []);
}
