import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  Search,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-react";
import { client as c, type Msg, type Room } from "./client";
import { useResultPosition } from "./resultPosition";
import { dayRange, dayLabel } from "./DaySearch";
import "./conversationSearch.css";

export const messageFilters = [
  ["", "Все"],
  ["mentioned", "Упоминания"],
  ["comments", "Комментарии"],
  ["media", "Медиа"],
  ["audio", "Аудио"],
  ["files", "Файлы"],
  ["links", "Ссылки"],
  ["polls", "Опросы"],
  ["tasks", "Списки дел"],
  ["pinned", "Закреплённые"],
] as const;
type Page = { key: string; items: Msg[]; more: boolean; before: number };
type Trail = { key: string; cursors: number[]; reverse?: boolean };
export type SearchBookmark = {
  query: string;
  author: string;
  kind: string;
  day?: number;
  trail?: Trail;
  selection: { key: string; seq: number };
};

export function useConversationSearch(
  room: Room,
  thread: number,
  collection: string,
  savedFilter: number,
  paused = false,
  restore?: SearchBookmark,
) {
  const [opened, setOpened] = useState(!!restore);
  const [query, setQuery] = useState(restore?.query ?? "");
  const [author, setAuthor] = useState(restore?.author ?? "");
  const [kind, setKind] = useState(restore?.kind ?? "");
  const [trail, setTrail] = useState<Trail | undefined>(restore?.trail);
  const [date, setDate] = useState(restore?.day ?? 0);
  const [page, setPage] = useState<Page>();
  const [failure, setFailure] = useState({ key: "", message: "" });
  const [retry, setRetry] = useState(0);
  const [selection, select] = useState(
    restore?.selection ?? { key: "", seq: 0 },
  );
  const supported = c.searchAPI >= 1;
  const saved = room.kind === "saved";
  const filter = saved
    ? ["", "media", "files", "links", "pinned"][savedFilter]
    : kind;
  const term = query.trim();
  const dated = supported && c.calendarAPI > 0;
  const day = dated ? date : 0;
  const active = !!(
    term ||
    day ||
    (supported && (author || filter || (saved && collection)))
  );
  const filters = {
    room: room.id,
    query: term,
    ...(supported && {
      author,
      filter,
      ...(saved && { collection }),
      ...(thread > 0 && { thread }),
    }),
  };
  const criteria = JSON.stringify(
    day ? { ...filters, dateRange: dayRange(day) } : filters,
  );
  const cursors = trail?.key === criteria ? trail.cursors : [];
  const before = cursors.at(-1) ?? 0;
  const key = criteria + ":" + before;
  const current = active && page?.key === key ? page : undefined;
  const error = failure.key === key ? failure.message : "";
  const loading = active && !current && !error;
  const cursor = c.cursor;
  // Revalidate in place after edits. Do not clear the current page when a
  // different room changes, or allow a late response to replace a new term.
  const refresh = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (paused) return;
    if (!active) {
      setPage(undefined);
      setFailure({ key: "", message: "" });
      return;
    }
    let live = true,
      running = false,
      again = false;
    const controller = new AbortController();
    setFailure({ key: "", message: "" });
    let timer = window.setTimeout(request, before || !term || retry ? 0 : 200);
    refresh.current = () => {
      if (running) again = true;
      else if (!timer) timer = window.setTimeout(request, 200);
    };
    async function request() {
      timer = 0;
      running = true;
      try {
        const d = await c.api(
          "search",
          { ...JSON.parse(criteria), before },
          controller.signal,
        );
        if (!live) return;
        const raw: Msg[] = d.messages;
        const items =
          supported || !thread ? raw : raw.filter((m) => m.thread === thread);
        setPage({
          key,
          items,
          more: d.more ?? raw.length === 100,
          before: raw.at(-1)?.seq || 0,
        });
        setFailure({ key: "", message: "" });
      } catch (cause) {
        if (!live) return;
        setPage(undefined);
        setFailure({
          key,
          message: cause instanceof Error ? cause.message : "Поиск недоступен",
        });
      } finally {
        running = false;
        if (live && again) {
          again = false;
          refresh.current?.();
        }
      }
    }
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
      refresh.current = undefined;
    };
  }, [active, key, retry, paused]);
  useEffect(() => {
    refresh.current?.();
  }, [cursor]);
  const matched = useMemo(() => {
    if (!current) return [];
    const changed = new Map(c.messages.map((m) => [m.seq, m]));
    return current.items.filter((m) => !changed.get(m.seq)?.deleted);
  }, [current, cursor]);
  const index =
    selection.key === key
      ? matched.findIndex((m) => m.seq === selection.seq)
      : -1;
  const position =
    index >= 0
      ? index
      : trail?.key === criteria && trail?.reverse
        ? Math.max(0, matched.length - 1)
        : 0;
  const selected = matched[position]?.seq;
  const canOlder = !!current?.more && !!current.before;
  const canNewer = cursors.length > 0;
  const older = () => {
    if (!canOlder || !current) return;
    select({ key: "", seq: 0 });
    setTrail({ key: criteria, cursors: [...cursors, current.before] });
  };
  const newer = (reverse = false) => {
    if (!canNewer) return;
    select({ key: "", seq: 0 });
    setTrail({ key: criteria, cursors: cursors.slice(0, -1), reverse });
  };
  const step = (delta: number) => {
    const item = matched[position + delta];
    if (item) select({ key, seq: item.seq });
    else if (delta > 0) older();
    else newer(true);
  };
  useResultPosition(!paused && active ? selected : undefined, key);
  const close = () => {
    setQuery("");
    setKind("");
    setAuthor("");
    setDate(0);
    setOpened(false);
    setTrail(undefined);
    select({ key: "", seq: 0 });
    setRetry(0);
  };
  const reset = () => {
    setTrail(undefined);
    select({ key: "", seq: 0 });
    setRetry(0);
  };
  const people = useMemo(() => {
    if (!opened || !supported || saved) return [];
    const ids = new Set<string>(room.people.map((p) => p.uid));
    for (const m of c.messages)
      if (m.room === room.id && m.uid && !m.deleted) ids.add(m.uid);
    if (author) ids.add(author);
    return Array.from(ids, (uid) => {
      const user = c.user(uid);
      return { uid, name: uid === c.me ? "Я" : user.name, nick: user.nick };
    }).sort((a, b) =>
      a.uid === c.me
        ? -1
        : b.uid === c.me
          ? 1
          : a.name.localeCompare(b.name, "ru"),
    );
  }, [room, author, supported, saved, cursor, opened]);
  return {
    active,
    bookmark: (seq: number): SearchBookmark => ({
      query,
      author,
      kind,
      day,
      trail,
      selection: { key, seq },
    }),
    opened,
    day,
    dated,
    dateScope: JSON.stringify(filters),
    onDay: (value: number) => {
      setDate(value);
      setOpened(true);
      reset();
    },
    open: () => setOpened(true),
    close,
    query,
    term,
    kind,
    author,
    saved,
    thread,
    supported,
    people,
    loading,
    error,
    retry: () => setRetry((i) => i + 1),
    canOlder,
    canNewer,
    older,
    newer,
    selected,
    select: (seq: number) => select({ key, seq }),
    step,
    position,
    page: cursors.length + 1,
    matched,
    change: (value: string) => {
      setQuery(value);
      reset();
    },
    by: (uid: string) => {
      setAuthor(uid);
      reset();
    },
    category: (value: string) => {
      setKind(value);
      reset();
    },
  };
}

type SearchState = ReturnType<typeof useConversationSearch>;
export function SearchControls({
  find: f,
  close,
  calendar,
}: {
  find: SearchState;
  close: () => void;
  calendar: () => void;
}) {
  const hint = f.saved
    ? "Поиск в избранном"
    : f.thread
      ? "Поиск в ветке"
      : "Поиск в чате";
  const name = f.people.find((p) => p.uid === f.author)?.name;
  const category = messageFilters.find(([value]) => value === f.kind)?.[1];
  return (
    <div role="search" aria-label={hint} className="conversationFind">
      <div className="findEntry">
        <label className="search">
          <Search size={17} aria-hidden />
          <input
            autoFocus
            type="search"
            value={f.query}
            enterKeyHint="search"
            aria-label={hint}
            placeholder={hint}
            onChange={(e) => f.change(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (!f.loading) f.step(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (f.query) f.change("");
                else close();
              }
            }}
          />
        </label>
        {f.dated && (
          <button
            type="button"
            className={"dayOpen" + (f.day ? " active" : "")}
            aria-label={
              f.day ? "Дата поиска · " + dayLabel(f.day) : "Поиск по дате"
            }
            title={f.day ? dayLabel(f.day) : "Поиск по дате"}
            onClick={calendar}
          >
            <CalendarDays size={17} />
            {f.day ? dayLabel(f.day, true) : null}
          </button>
        )}
        {f.canOlder && (
          <button
            className="findPaging"
            type="button"
            aria-label="На страницу раньше"
            title="На страницу раньше"
            onClick={f.older}
          >
            <ChevronsUp size={17} />
            <span>Раньше</span>
          </button>
        )}
        {f.canNewer && (
          <button
            className="findPaging"
            type="button"
            aria-label="На страницу новее"
            title="На страницу новее"
            onClick={() => f.newer()}
          >
            <ChevronsDown size={17} />
            <span>Новее</span>
          </button>
        )}
        <button
          type="button"
          aria-label="Закрыть поиск"
          title="Закрыть поиск"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <div className="findTools">
        {f.supported && !f.saved && (
          <>
            <label
              className={f.author ? "applied" : ""}
              title={name || "Все авторы"}
            >
              <UserRound size={14} />
              <span>{name || "Автор"}</span>
              <ChevronDown size={12} />
              <select
                aria-label="Автор сообщения"
                value={f.author}
                onChange={(e) => f.by(e.target.value)}
              >
                <option value="">Все авторы</option>
                {f.people.map((p) => (
                  <option value={p.uid} key={p.uid}>
                    {p.name}
                    {p.nick ? " · @" + p.nick : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className={f.kind ? "applied" : ""} title={category}>
              <SlidersHorizontal size={14} />
              <span>{category}</span>
              <ChevronDown size={12} />
              <select
                aria-label="Тип сообщения"
                value={f.kind}
                onChange={(e) => f.category(e.target.value)}
              >
                {messageFilters
                  .filter(([v]) => !f.thread || v !== "comments")
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
          </>
        )}
        {f.active && (
          <div className="findNavigation">
            <output aria-live="polite" title={"Страница " + f.page}>
              {f.page > 1 && (
                <span className="findPageNumber">Стр. {f.page} · </span>
              )}
              {f.loading
                ? "…"
                : f.matched.length
                  ? f.position +
                    1 +
                    " / " +
                    f.matched.length +
                    (f.canOlder ? "+" : "")
                  : "0"}
            </output>
            <button
              aria-label="Результат старше"
              title="Результат старше · Enter"
              disabled={!f.canOlder && f.position + 1 >= f.matched.length}
              onClick={() => f.step(1)}
            >
              <ChevronUp size={18} />
            </button>
            <button
              aria-label="Результат новее"
              title="Результат новее · Shift + Enter"
              disabled={!f.canNewer && f.position === 0}
              onClick={() => f.step(-1)}
            >
              <ChevronDown size={18} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
export function SearchPageButton({
  find,
  older,
}: {
  find: SearchState;
  older: boolean;
}) {
  if (older ? !find.canOlder : !find.canNewer) return null;
  return (
    <button
      className="more searchPage"
      onClick={() => (older ? find.older() : find.newer())}
    >
      {older ? "Результаты раньше" : "Результаты новее"}
    </button>
  );
}
export function SearchNotice({ find: f }: { find: SearchState }) {
  if (f.matched.length) return null;
  return (
    <div className="findNotice" role="status">
      {f.loading ? (
        "Ищем…"
      ) : f.error ? (
        <>
          <span>{f.error}</span>
          <button onClick={f.retry}>Повторить поиск</button>
        </>
      ) : (
        <>
          <Search size={24} />
          <strong>Ничего не найдено</strong>
          <span>Измените запрос или фильтры</span>
        </>
      )}
    </div>
  );
}
