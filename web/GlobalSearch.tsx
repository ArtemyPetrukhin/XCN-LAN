import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MessagesSquare,
  FileText,
  CheckSquare,
  ChartColumn,
  RotateCw,
} from "lucide-react";
import { client as c, type Room } from "./client";
import { messageFilters } from "./ConversationSearch";
import "./globalSearch.css";

type Scope = "all" | "messages" | "people" | "chats";
export type Hit = {
  room: string;
  seq: number;
  uid: string;
  time: string;
  thread: number;
  field: "filename" | "task" | "option" | "text";
  lead: string;
  match: string;
  tail: string;
};
type Page = { key: string; items: Hit[]; more: boolean };
type Trail = { key: string; cursors: number[]; reverse?: boolean };

export function useGlobalSearch(input: string) {
  const query = input.trim();
  const [scope, setScope] = useState<Scope>("all");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState<Page>();
  const [trail, setTrail] = useState<Trail>();
  const [failure, setFailure] = useState({ key: "", error: "" });
  const [attempt, retry] = useState(0);
  const [choice, choose] = useState({ key: "", seq: 0 });
  const launch = !!query && !!c.globalSearchAPI && !!c.aroundAPI;
  const enabled = launch && (scope === "all" || scope === "messages");
  const kind = scope === "messages" ? filter : "";
  const criteria = JSON.stringify({ query, filter: kind });
  const cursors = trail?.key === criteria ? trail.cursors : [];
  const before = cursors.at(-1) ?? 0;
  const key = criteria + ":" + before;
  const current = enabled && page?.key === key ? page : undefined;
  const failureText = enabled && failure.key === key ? failure.error : "";
  const rooms = enabled
    ? c.rooms
        .map((r) => r.id)
        .sort()
        .join("/")
    : "";
  const dirty = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!query) {
      setScope("all");
      setFilter("");
      setTrail(undefined);
      choose({ key: "", seq: 0 });
    }
  }, [query]);
  useEffect(() => {
    setFailure({ key: "", error: "" });
    if (!enabled) {
      setPage(undefined);
      return;
    }
    const controller = new AbortController();
    let running = false,
      refresh = false;
    let timer = window.setTimeout(load, before || attempt ? 0 : 230);
    dirty.current = () => {
      if (running) refresh = true;
      else if (!timer) timer = window.setTimeout(load, 230);
    };
    async function load() {
      timer = 0;
      running = true;
      try {
        const d = await c.api(
          "searchAll",
          { query, filter: kind, before },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setPage({ key, items: d.messages, more: !!d.more });
        setFailure({ key: "", error: "" });
      } catch (e) {
        if (!controller.signal.aborted) {
          setPage(undefined);
          setFailure({
            key,
            error:
              e instanceof Error ? e.message : "Не удалось выполнить поиск",
          });
        }
      } finally {
        running = false;
        if (refresh && !controller.signal.aborted) {
          refresh = false;
          dirty.current?.();
        }
      }
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      dirty.current = undefined;
    };
  }, [key, enabled, attempt]);
  useEffect(() => {
    dirty.current?.();
  }, [c.cursor, rooms, c.historyGeneration]);
  const deleted = current
    ? new Set(c.messages.filter((m) => m.deleted).map((m) => m.seq))
    : undefined;
  const items = (current?.items ?? []).filter(
    (x) => c.chat(x.room) && !deleted?.has(x.seq),
  );
  const older = !!current?.more && !!current.items.length;
  const newer = !!cursors.length;
  const selected =
    choice.key === key ? items.find((x) => x.seq === choice.seq) : undefined;
  const setChoice = (h: Hit) => choose({ seq: h.seq, key });
  const turn = (back: boolean) => {
    if ((back && !newer) || (!back && !older)) return;
    const next = back
      ? cursors.slice(0, -1)
      : [...cursors, current!.items.at(-1)!.seq];
    setTrail({ key: criteria, cursors: next, reverse: back });
    choose({ key: "", seq: 0 });
  };
  const selectKey = selected?.seq;
  useLayoutEffect(() => {
    if (!selectKey) return;
    document
      .getElementById("global-hit-" + selectKey)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectKey]);
  useLayoutEffect(() => {
    if (current && trail?.key === criteria && items.length && !choice.seq)
      setChoice(trail.reverse ? items.at(-1)! : items[0]);
  }, [current?.key, trail]);
  const step = (amount: number) => {
    const i = selected
      ? items.indexOf(selected) + amount
      : amount > 0
        ? 0
        : items.length - 1;
    if (items[i]) setChoice(items[i]);
    else turn(amount < 0);
  };
  const reset = () => {
    setTrail(undefined);
    choose({ key: "", seq: 0 });
    retry(0);
  };
  return {
    launch,
    enabled,
    scope,
    kind,
    showPeople: !launch || scope === "all" || scope === "people",
    showChats: !launch || scope === "all" || scope === "chats",
    changeScope: (next: Scope) => {
      setScope(next);
      reset();
    },
    changeKind: (next: string) => {
      setFilter(next);
      reset();
    },
    selected,
    items,
    older,
    newer,
    step,
    turn,
    reset,
    setChoice,
    number: cursors.length + 1,
    retry: () => retry((x) => x + 1),
    failure: failureText,
    loading: enabled && !current && !failureText,
  };
}

type Model = ReturnType<typeof useGlobalSearch>;

export function SearchScopes({ find: f }: { find: Model }) {
  return (
    <div className="globalScopes" role="group" aria-label="Где искать">
      {(
        [
          ["all", "Всё"],
          ["messages", "Сообщения"],
          ["people", "Люди"],
          ["chats", "Чаты"],
        ] as const
      ).map(([scope, title]) => (
        <button
          key={scope}
          aria-pressed={f.scope === scope}
          onClick={() => f.changeScope(scope)}
        >
          {title}
        </button>
      ))}
    </div>
  );
}

function meta(h: Hit, room: Room) {
  const sender = h.uid === c.me ? "Вы" : c.user(h.uid).name;
  const field =
    h.field === "filename"
      ? "Файл"
      : h.field === "option"
        ? "Опрос"
        : h.field === "task"
          ? "Список дел"
          : "";
  return [room.archive ? "Архив" : "", h.thread ? "Ветка" : "", field, sender]
    .filter(Boolean)
    .join(" · ");
}
function Snippet({ h }: { h: Hit }) {
  const Icon = h.thread
    ? MessagesSquare
    : h.field === "filename"
      ? FileText
      : h.field === "task"
        ? CheckSquare
        : h.field === "option"
          ? ChartColumn
          : null;
  return (
    <span className="globalExcerpt" dir="auto">
      {Icon && <Icon size={13} />}
      {h.lead}
      <mark>{h.match}</mark>
      {h.tail}
    </span>
  );
}

export function GlobalResults({
  find: f,
  open,
  portrait,
  when,
  showEmpty,
}: {
  find: Model;
  open: (h: Hit) => void;
  portrait: (r: Room) => ReactNode;
  when: (h: Hit) => string;
  showEmpty: boolean;
}) {
  if (!f.enabled) return null;
  if (
    !f.items.length &&
    !f.older &&
    !f.newer &&
    !f.loading &&
    !f.failure &&
    !showEmpty &&
    f.scope === "all"
  )
    return null;
  const pages = f.older || f.newer;
  const pager = pages && (
    <div className="globalPages">
      <button
        aria-label="Более новые результаты"
        onClick={() => f.turn(true)}
        disabled={!f.newer}
      >
        <ChevronLeft size={16} />
        Новее
      </button>
      <span>Стр. {f.number}</span>
      <button
        aria-label="Более ранние результаты"
        onClick={() => f.turn(false)}
        disabled={!f.older}
      >
        Раньше
        <ChevronRight size={16} />
      </button>
    </div>
  );
  return (
    <section className="globalResults" aria-label="Сообщения во всех чатах">
      <div className="globalTools">
        <div className="globalTitle">
          <h3 className="listLabel">Сообщения</h3>
          {f.scope === "messages" && (
            <label className="globalCategory">
              <span>
                {messageFilters.find(([value]) => value === f.kind)?.[1] ||
                  "Все"}
              </span>
              <ChevronDown size={14} />
              <select
                aria-label="Тип сообщения во всех чатах"
                value={f.kind}
                onChange={(e) => f.changeKind(e.target.value)}
              >
                {messageFilters.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {pager}
      </div>
      {(f.loading || f.failure || !f.items.length) && (
        <div className="globalStatus" role="status">
          {f.failure ? (
            <>
              {f.failure}
              <button onClick={f.retry}>
                <RotateCw size={14} />
                Повторить поиск
              </button>
            </>
          ) : f.loading ? (
            "Ищем в переписке…"
          ) : (
            "Ничего не найдено"
          )}
        </div>
      )}
      {f.items.map((h) => {
        const room = c.chat(h.room)!;
        const saved = room.kind === "saved";
        const title = saved ? "Избранное" : c.title(room);
        return (
          <button
            key={h.seq}
            id={"global-hit-" + h.seq}
            className="globalHit"
            aria-current={h.seq === f.selected?.seq || undefined}
            onClick={() => open(h)}
          >
            {saved ? (
              <span className="globalSaved">
                <Bookmark size={19} />
              </span>
            ) : (
              portrait(room)
            )}
            <span className="globalHitBody">
              <span className="globalWhere">
                <strong>{title}</strong>
                <time>{when(h)}</time>
              </span>
              <span className="globalAuthor">{meta(h, room)}</span>
              <Snippet h={h} />
            </span>
          </button>
        );
      })}
    </section>
  );
}
