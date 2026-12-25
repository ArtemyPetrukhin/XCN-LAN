import {
  useState,
  useLayoutEffect,
  useRef,
  type RefObject,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { CornerDownLeft } from "lucide-react";
import { client as c, say, type Room, type Row } from "./client";
import "./mentions.css";

// Names are resolved on the server. Don't turn an email, a URL or a
// member with a matching nickname from a different room into a profile link.
export function mentionText(
  text: string,
  ids: string[] | undefined,
  open: (id: string) => void,
) {
  if (!ids?.length || !text.includes("@")) return text;
  const members = new Map(
    ids.map((id) => [String(c.user(id).nick).toLowerCase(), id]),
  );
  let pos = 0;
  const parts: ReactNode[] = [];
  for (const token of text.matchAll(/(^|[^\p{L}\p{N}_@])@([\p{L}0-9_.-]+)/gu)) {
    const full = token[2].toLowerCase();
    const nick = members.has(full) ? full : full.replace(/\.+$/, "");
    const uid = members.get(nick);
    if (!uid || !nick) continue;
    const start = token.index! + token[1].length;
    parts.push(text.slice(pos, start));
    pos = start + nick.length + 1;
    parts.push(
      <button
        key={start}
        className="mentionLink"
        title={c.user(uid).name}
        onClick={() => open(uid)}
      >
        {text.slice(start, pos)}
      </button>,
    );
  }
  parts.push(text.slice(pos));
  return parts;
}

type Token = { start: number; end: number; query: string };
function tokenAt(el: HTMLTextAreaElement): Token | null {
  const caret = el.selectionStart;
  if (caret !== el.selectionEnd) return null;
  const before = el.value.slice(0, caret);
  const match = before.match(/(?:^|[^\p{L}\p{N}_@])@([\p{L}0-9_.-]*)$/u);
  if (!match || /https?:\/\/\S*$/i.test(before)) return null;
  const query = match[1];
  const suffix =
    el.value
      .slice(caret)
      .match(/^[\p{L}0-9_.-]+/u)?.[0]
      .replace(/\.+$/, "") || "";
  return { start: caret - query.length - 1, end: caret + suffix.length, query };
}
export function useMentionCompletion(
  room: Room,
  draft: string,
  field: RefObject<HTMLTextAreaElement | null>,
  change: (text: string) => void,
  avatar: (uid: string) => ReactNode,
) {
  const [token, setToken] = useState<Token | null>(null);
  const [index, select] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const query = token?.query.toLowerCase() ?? "";
  const candidates =
    token &&
    draft.slice(token.start, token.start + token.query.length + 1) ===
      "@" + token.query
      ? room.people
          .filter((p) => p.uid !== c.me)
          .map((p) => c.user(p.uid))
          .filter(
            (u) =>
              u.nick &&
              (u.nick.toLowerCase().includes(query) ||
                u.name.toLowerCase().includes(query)),
          )
          .sort(
            (a, b) =>
              Number(b.nick.toLowerCase().startsWith(query)) -
                Number(a.nick.toLowerCase().startsWith(query)) ||
              a.name.localeCompare(b.name, "ru"),
          )
      : [];
  const active = index < candidates.length ? index : 0;
  const show = candidates.length > 0;
  const nextCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Restore the caret as the insertion commits, before any following edit.
    const offset = nextCaret.current;
    if (offset === null) return;
    nextCaret.current = null;
    field.current?.setSelectionRange(offset, offset);
  });
  useLayoutEffect(() => {
    if (show)
      list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, show, query]);
  const refresh = (el: HTMLTextAreaElement) => {
    if (room.kind === "saved") return;
    const next = tokenAt(el);
    if (
      token?.start === next?.start &&
      token?.end === next?.end &&
      token?.query === next?.query
    )
      return;
    setToken(next);
    select(0);
  };
  const insert = (user: Row) => {
    if (!token || !field.current) return;
    const next = draft.slice(0, token.start) + "@" + user.nick + " ";
    const text = next + draft.slice(token.end).replace(/^ /, "");
    if (text.length > field.current.maxLength)
      return say("Не хватает места для упоминания");
    field.current.focus();
    nextCaret.current = next.length;
    change(text);
    setToken(null);
  };
  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !show ||
      e.nativeEvent.isComposing ||
      e.metaKey ||
      e.altKey ||
      e.ctrlKey ||
      e.shiftKey
    )
      return false;
    switch (e.key) {
      case "ArrowDown":
        select((active + 1) % candidates.length);
        break;
      case "ArrowUp":
        select((active + candidates.length - 1) % candidates.length);
        break;
      case "Enter":
      case "Tab":
        insert(candidates[active]);
        break;
      case "Escape":
        setToken(null);
        break;
      default:
        return false;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    handleKey,
    refresh,
    fieldProps: {
      "aria-autocomplete": "list" as const,
      "aria-controls": show ? "mention-list" : undefined,
      "aria-activedescendant": show ? "mention-" + active : undefined,
      onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) =>
        refresh(e.currentTarget),
      onFocus: (e: React.FocusEvent<HTMLTextAreaElement>) =>
        refresh(e.currentTarget),
      onBlur: () => setToken(null),
    },
    popup: show && (
      <div
        className="mentionChoices scroll"
        ref={list}
        id="mention-list"
        role="listbox"
        aria-label="Участники чата"
      >
        {candidates.map((u, i) => (
          <button
            role="option"
            key={u.id}
            id={"mention-" + i}
            aria-selected={active === i}
            tabIndex={-1}
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(u)}
          >
            {avatar(u.id)}
            <span className="pair">
              <strong>{u.name}</strong>
              <small>@{u.nick}</small>
            </span>
            {active === i && <CornerDownLeft size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
    ),
  };
}
