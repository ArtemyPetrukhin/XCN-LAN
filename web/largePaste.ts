import {
  useLayoutEffect,
  useState,
  type RefObject,
  type KeyboardEvent,
} from "react";

type Change = {
  scope: string;
  before: string;
  after: string;
  start: number;
  end: number;
  scroll: number;
};

// Some engines insert multiline input one paragraph at a time. Replace the
// selected range with one value change, keeping a scoped undo for that paste.
// Leave IME composition and small edits to the browser's native undo stack.
export function useLargePaste(
  field: RefObject<HTMLTextAreaElement | null>,
  scope: string,
  draft: string,
  change: (text: string) => void,
  refresh: (field: HTMLTextAreaElement) => void,
) {
  const [action, remember] = useState<Change>();
  const current =
    action?.scope === scope && action.after === draft ? action : undefined;
  const insert = (text: string) => {
    const el = field.current;
    if (!el || text.length < 4096) return false;
    const {
      selectionStart: start,
      selectionEnd: end,
      value: before,
      scrollTop: scroll,
    } = el;
    const value = text.replace(/\r\n?/g, "\n");
    const after = before.slice(0, start) + value + before.slice(end);
    const cursor = start + value.length;
    el.value = after;
    el.setSelectionRange(cursor, cursor);
    if (cursor === after.length) el.scrollTop = el.scrollHeight;
    remember({ scope, before, after, start, end, scroll });
    change(after);
    refresh(el);
    return true;
  };
  const undo = current
    ? () => {
        const el = field.current;
        if (!el || el.value !== current.after) return;
        remember(undefined);
        el.value = current.before;
        change(current.before);
        el.focus();
        el.setSelectionRange(current.start, current.end);
        el.scrollTop = current.scroll;
        refresh(el);
      }
    : undefined;
  useLayoutEffect(() => {
    if (action && !current) remember(undefined);
    const el = field.current;
    if (!el) return;
    const beforeInput = (e: InputEvent) => {
      if (e.defaultPrevented || !e.cancelable || e.isComposing) return;
      if (e.inputType === "historyUndo" && undo) {
        e.preventDefault();
        undo();
      } else if (
        (e.inputType === "insertFromPaste" || e.inputType === "insertText") &&
        e.data &&
        insert(e.data)
      )
        e.preventDefault();
    };
    el.addEventListener("beforeinput", beforeInput);
    return () => el.removeEventListener("beforeinput", beforeInput);
  });
  const handleUndo = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      undo &&
      (e.metaKey || e.ctrlKey) &&
      e.code === "KeyZ" &&
      !e.altKey &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      undo();
      return true;
    }
    return false;
  };
  return { insert, undo, handleUndo };
}
