import { useLayoutEffect, useRef } from "react";

// One return path for the full-screen photo, document and message readers.
// These views sit above the conversation or the attachments gallery.
let onBack: (() => void) | undefined;
const closed = new Set<() => void>();
const visibility = new Set<() => void>();
export function observeViewer(listener: () => void) {
  visibility.add(listener);
  return () => {
    visibility.delete(listener);
  };
}
export function viewerVisible() {
  return !!onBack;
}
export function backFromMedia() {
  if (!onBack) return false;
  onBack();
  return true;
}
export function whenViewerCloses(listener: () => void) {
  closed.add(listener);
  return () => {
    closed.delete(listener);
  };
}
export function useViewerBack(dismiss: () => void) {
  const latest = useRef(dismiss);
  useLayoutEffect(() => {
    latest.current = dismiss;
  });
  useLayoutEffect(() => {
    const parent = history.state;
    const restore = () => {
      history.pushState(parent, "", "");
      latest.current();
    };
    onBack = restore;
    visibility.forEach((listener) => listener());
    return () => {
      if (onBack !== restore) return;
      onBack = undefined;
      visibility.forEach((listener) => listener());
      requestAnimationFrame(() => {
        if (!onBack) closed.forEach((f) => f());
      });
    };
  }, []);
}
