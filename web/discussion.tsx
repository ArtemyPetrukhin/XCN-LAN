import {
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  type CSSProperties,
} from "react";
import {
  ChevronRight,
  MessagesSquare,
  Quote,
  Reply,
  RotateCcw,
} from "lucide-react";
import { client as c, say, type Msg } from "./client";
import "./discussion.css";
import { rootPreview } from "./Reading";

const forms = new Intl.PluralRules("ru");
export function commentCount(n: number) {
  const form = forms.select(n);
  return (
    n +
    " " +
    (form === "one"
      ? "комментарий"
      : form === "few"
        ? "комментария"
        : "комментариев")
  );
}
export const removedRoot =
  "Сообщение удалено. Ветка доступна только для чтения.";
type Page = { root?: Msg; items: Msg[]; error?: string };

export function useDiscussion(room: string, seq: number) {
  const [page, show] = useState<Page>({ items: [] });
  const [attempt, retry] = useState(0);
  const [loadingOlder, loading] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!seq) return;
    let live = true;
    // Sync pushes counter changes, edits and tombstones. Keep full discussion
    // pages local to this view so they can't advance the main chat cursor.
    c.api("thread", { room, seq })
      .then((data) => {
        if (!live) return;
        const newest: Msg[] = data.messages.reverse();
        show((old) => {
          const older =
            newest.length === 100
              ? old.items.filter((m) => m.seq < newest[0].seq)
              : [];
          const known = new Map(
            c.messages
              .filter((m) => m.thread === seq && m.room === room)
              .map((m) => [m.seq, m]),
          );
          const retained = older
            .map((m) => known.get(m.seq) || m)
            .filter((m) => !m.deleted);
          return { root: data.root, items: [...retained, ...newest] };
        });
      })
      .catch((err) => {
        if (live)
          show((old) => ({ ...old, error: err.message || "Ветка недоступна" }));
      });
    return () => {
      live = false;
    };
  }, [room, seq, c.cursor, c.status, attempt]);
  const older = async (prepare: () => void) => {
    if (!seq || loadingOlder || !page.items.length) return;
    const generation = c.historyGeneration, start = c.cursor;
    loading(true);
    try {
      const data = await c.api("thread", {
        room,
        seq,
        before: page.items[0].seq,
      });
      if (!alive.current || generation !== c.historyGeneration || !c.chat(room)) return;
      prepare();
      show((old) => {
        const index = new Map<number, Msg>();
        const rows = c.historyRows(room, data.messages, data.cursor ?? start);
        for (const m of [...rows, ...old.items])
          if (!m.deleted && m.thread === seq) index.set(m.seq, m);
        return {
          ...old,
          items: [...index.values()].sort((a, b) => a.seq - b.seq),
        };
      });
    } catch (e) {
      if (alive.current) say(e);
    } finally {
      if (alive.current) loading(false);
    }
  };
  return {
    ...page,
    hasOlder:
      page.items.length > 0 && page.items.length < (page.root?.comments ?? 0),
    loadingOlder,
    older,
    retry: () => retry((x) => x + 1),
  };
}

type QuoteFn = (m: Msg, text: string) => void;
const count = (s: string) => Array.from(s).length;
const valid = (s: string) => s.trim() !== "" && count(s) <= 500;
export function QuotePicker({
  message,
  onChoose,
}: {
  message: Msg;
  onChoose: QuoteFn;
}) {
  const source: string = message.text;
  const [start, setStart] = useState(-1);
  const [end, setEnd] = useState(-1);
  const [extend, setExtend] = useState(false);
  const chosen = start < 0 ? "" : source.slice(start, end);
  const choose = (left: number, right: number) => {
    if (!extend) {
      setStart(left);
      setEnd(right);
      setExtend(true);
    } else {
      setStart(Math.min(start, left));
      setEnd(Math.max(end, right));
      setExtend(false);
    }
  };
  // Keep punctuation and original spacing in the selected slice.
  const chunks = source.matchAll(
    /[\p{L}\p{M}\p{N}_]+(?:[-’'][\p{L}\p{M}\p{N}_]+)*|\s+|[^\s]/gu,
  );
  return (
    <div className="quotePicker">
      <h2>Фрагмент сообщения</h2>
      <p>
        Нажмите на слово. Чтобы выбрать фразу, нажмите ещё и на последнее слово.
      </p>
      <div className="quoteTokens scroll">
        {[...chunks].map((match) => {
          const left = match.index!,
            word = match[0],
            right = left + word.length;
          return /^\s/.test(word) ? (
            word
          ) : (
            <button
              key={left}
              aria-pressed={start <= left && end >= right}
              onClick={() => choose(left, right)}
            >
              {word}
            </button>
          );
        })}
      </div>
      <div className="quoteMeter">
        <button
          onClick={() => {
            setStart(-1);
            setEnd(-1);
            setExtend(false);
          }}
          disabled={start < 0}
        >
          <RotateCcw size={14} /> Сбросить
        </button>
        <small className={count(chosen) > 500 ? "danger" : ""}>
          {count(chosen)} / 500
        </small>
      </div>
      <button
        className="primary"
        disabled={!valid(chosen)}
        onClick={() => onChoose(message, chosen)}
      >
        <Quote size={17} />
        Цитировать
      </button>
    </div>
  );
}

function selection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const source = (
    node instanceof Element ? node : node.parentElement
  )?.closest<HTMLElement>("[data-quote-source]");
  const text = sel.toString();
  if (!source || !valid(text)) return;
  return {
    seq: Number(source.dataset.quoteSource),
    text,
    rect: range.getBoundingClientRect(),
  };
}
export function selectedFor(message: Msg) {
  const range = selection();
  return range?.seq === message.seq && message.text?.includes(range.text)
    ? range.text
    : undefined;
}

export function QuoteShortcut({
  items,
  onChoose,
}: {
  items: Msg[];
  onChoose: QuoteFn;
}) {
  const [range, setRange] = useState<ReturnType<typeof selection>>();
  useLayoutEffect(() => {
    const update = () => setRange(selection());
    const hide = () => setRange(undefined);
    document.addEventListener("selectionchange", update);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);
  if (!range) return null;
  const m = items.find((item) => item.seq === range.seq);
  if (!m?.text?.includes(range.text)) return null;
  const { rect, text } = range;
  const x = Math.min(
    window.innerWidth - 80,
    Math.max(80, rect.left + rect.width / 2),
  );
  const y =
    rect.top - (visualViewport?.offsetTop || 0) < 58
      ? rect.bottom + 7
      : rect.top - 47;
  return (
    <button
      className="quoteShortcut"
      style={{ left: x, top: y } as CSSProperties}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => onChoose(m, text)}
    >
      <Quote size={16} />
      Цитировать
    </button>
  );
}

export function ThreadRoot({
  m,
  quote,
  reply,
  read,
}: {
  m: Msg;
  quote: () => void;
  reply: () => void;
  read?: () => void;
}) {
  if (m.deleted) return <div className="deletedThread">{removedRoot}</div>;
  return (
    <div className="threadRoot" id={"m" + m.seq}>
      <MessagesSquare size={19} />
      <div className="threadSource">
        <strong>{c.user(m.uid).name}</strong>
        <span
          className="body scroll"
          data-quote-source={m.text ? m.seq : undefined}
        >
          {read ? rootPreview(m.text)+"…" : m.text || m.filename || "Сообщение"}
        </span>
        {read && <button className="readRoot" onClick={read}>Читать целиком <ChevronRight size={14}/></button>}
      </div>
      {m.text && (
        <button
          className="icon"
          aria-label="Цитировать исходное сообщение"
          title="Цитировать исходное сообщение"
          onClick={quote}
        >
          <Quote size={17} />
        </button>
      )}
      <button
        className="icon"
        aria-label="Ответить на исходное сообщение"
        title="Ответить на исходное сообщение"
        onClick={reply}
      >
        <Reply size={18} />
      </button>
    </div>
  );
}
export function ThreadButton({
  count,
  unread,
  onOpen,
}: {
  count: number;
  unread: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      className={"threadButton" + (unread ? " fresh" : "")}
      onClick={onOpen}
    >
      <MessagesSquare size={16} />
      {commentCount(count)}
      <ChevronRight size={14} />
    </button>
  );
}
