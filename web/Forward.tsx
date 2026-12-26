import { stamp } from "./chatTime";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  BellOff,
  Check,
  ChevronRight,
  EyeOff,
  Forward,
  ListChecks,
  Search,
  Send,
} from "lucide-react";
import {
  client as c,
  say,
  snapshot,
  subscribe,
  uuid,
  type Msg,
  type Room,
  type Row,
} from "./client";
import "./forward.css";

type Target = {
  key: string;
  room?: Room;
  person?: Row;
  title: string;
  detail: string;
  rank: number;
};
type Render = (room?: Room, uid?: string) => ReactNode;
function recipients(source: string, term: string) {
  const users = new Map(c.users.map((u) => [u.id, u]));
  const recent = new Map<string, number>();
  for (const m of c.messages) recent.set(m.room, m.seq);
  const list: Target[] = [];
  for (const r of c.rooms) {
    if (r.kind === "saved" || r.id === c.me) continue;
    const uid =
      r.kind === "direct" ? r.people.find((p) => p.uid !== c.me)?.uid : "";
    const person = users.get(uid);
    if (uid) users.delete(uid);
    if (r.id === source) continue;
    const detail =
      (r.archive ? "В архиве · " : "") +
      (person ? "@" + person.nick : "Участников · " + r.people.length);
    list.push({
      key: r.id,
      title: person?.name || c.title(r),
      room: r,
      person,
      detail,
      rank: recent.get(r.id) || 0,
    });
  }
  list.sort(
    (a, b) =>
      Number(!!a.room?.archive) - Number(!!b.room?.archive) ||
      (b.room?.pinRank || 0) - (a.room?.pinRank || 0) ||
      b.rank - a.rank ||
      a.title.localeCompare(b.title, "ru"),
  );
  for (const [uid, u] of users)
    if (uid !== c.me)
      list.push({
        key: uid,
        title: u.name,
        person: u,
        detail: "@" + u.nick,
        rank: 0,
      });
  const q = term.trim().toLocaleLowerCase();
  return list.filter(
    (t) => !q || (t.title + " " + t.detail).toLocaleLowerCase().includes(q),
  );
}
export function ForwardLabel({ message: m }: { message: Msg }) {
  const name = m.forwardAuthor ? c.user(m.forwardAuthor).name : "";
  return (
    <div className="forwardLabel">
      <Forward size={14} />
      <span>{name ? "Переслано · " + name : "Переслано без имени"}</span>
    </div>
  );
}

function Recipient({ target, portrait }: { target: Target; portrait: Render }) {
  return (
    <>
      {portrait(target.room, target.person?.id)}
      <span>
        <strong>{target.title}</strong>
        <small>{target.detail}</small>
      </span>
    </>
  );
}

function MessageSelection({
  items,
  selected,
  finish,
  back,
}: {
  items: Msg[];
  selected: number[];
  finish: (ids: number[]) => void;
  back: () => void;
}) {
  const [marked, mark] = useState(() => new Set(selected));
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <div className="forwardSheet">
      <div className="forwardTop">
        <button className="icon" aria-label="Отменить выбор" onClick={back}>
          <ArrowLeft size={20} />
        </button>
        <h2>Сообщения · {marked.size}/20</h2>
      </div>
      <div ref={list} className="forwardSource scroll">
        {items.map((m) => {
          const checked = marked.has(m.seq);
          return (
            <button
              className="row"
              aria-pressed={checked}
              disabled={!checked && marked.size >= 20}
              key={m.seq}
              onClick={() => {
                const next = new Set(marked);
                checked ? next.delete(m.seq) : next.add(m.seq);
                mark(next);
              }}
            >
              <i aria-hidden="true">
                {checked && <Check size={15} strokeWidth={3} />}
              </i>
              <span>
                <small>
                  {m.uid === c.me ? "Вы" : c.user(m.uid).name} ·{" "}
                  {stamp(m.time).compact}
                </small>
                <strong>
                  {[m.filename, m.text].filter(Boolean).join(" · ")}
                </strong>
              </span>
            </button>
          );
        })}
      </div>
      <div className="groupFooter">
        <button
          className="primary"
          disabled={!marked.size}
          onClick={() => finish([...marked].sort((a, b) => a - b))}
        >
          Выбрать получателя
        </button>
      </div>
    </div>
  );
}

type Props = {
  message: Msg;
  nearby: Msg[];
  close: () => void;
  portrait: Render;
};
export function ForwardSheet({ message, nearby, close, portrait }: Props) {
  useSyncExternalStore(subscribe, snapshot);
  const source = message.room;
  const [items] = useState(() => {
    const available = nearby.filter(
      (m) =>
        m.room === source &&
        !m.deleted &&
        m.seq > 0 &&
        (m.thread || 0) === (message.thread || 0),
    );
    if (!available.some((m) => m.seq === message.seq)) available.push(message);
    available.sort((a, b) => a.seq - b.seq);
    const at = available.findIndex((m) => m.seq === message.seq);
    // Keep DOM work bounded when forwarding from a deep history or search.
    return available.slice(Math.max(0, at - 50), at + 51);
  });
  const [picking, adjust] = useState(false);
  const [ids, selectIds] = useState([message.seq]);
  const [search, filter] = useState("");
  const [target, choose] = useState<Target>();
  const [data, preview] = useState<Row>();
  const [revision, refresh] = useState(0);
  const [error, fail] = useState("");
  const [busy, submitting] = useState(false);
  const [hidden, hide] = useState(false);
  const [silent, mute] = useState(false);
  const [comment, note] = useState("");
  const [index, point] = useState(0);
  const [retry, keep] = useState<Row>();
  const open = useRef(true);
  const list = useRef<HTMLDivElement>(null);
  const accessible = !!c.chat(source) && !!c.forwardAPI;
  const options = target || picking ? [] : recipients(source, search);
  const current = target?.room ? c.chat(target.key) : undefined;
  const changed =
    (!!target?.person && c.user(target.person.id).name !== target.title) ||
    (!!target?.room &&
      (!current ||
        current.rosterVersion !== target.room.rosterVersion ||
        current.title !== target.room.title));
  const hasAuthor = data?.items.some((m: Row) => m.forwardAuthor);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  useEffect(() => {
    if (!accessible) close();
  }, [accessible]);
  useEffect(() => {
    const abort = new AbortController();
    preview(undefined);
    fail("");
    c.api("forwardPreview", { ids }, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) preview(result);
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          fail(
            e.code
              ? e.message
              : "Не удалось загрузить сообщения. Проверьте связь.",
          );
      });
    return () => abort.abort();
  }, [revision, ids]);
  useEffect(() => {
    if (!target)
      list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, search, !!target]);
  if (!accessible) return null;
  const count = Array.from(comment.trim()).length;
  const more = count > 1000;
  const locked = busy || !!retry;
  const canSubmit = !!retry || (!!data && !changed && !more);
  function select(t?: Target) {
    if (locked) return;
    choose(t);
    if (data) fail("");
  }
  async function send() {
    if (!target || !canSubmit || busy) return;
    const request = retry || {
      ids,
      cid: uuid(),
      stamp: data?.stamp,
      ...(target.room
        ? { room: target.key, rosterVersion: target.room.rosterVersion }
        : { to: target.key }),
      hideAuthor: hidden,
      silent,
      comment: comment.trim(),
    };
    submitting(true);
    fail("");
    try {
      await c.api("forward", request);
      void c.sync();
      if (open.current) {
        close();
        say("Переслано · " + target.title);
      }
    } catch (e: any) {
      if (!open.current) return;
      submitting(false);
      if (!e.code || e.code >= 500) {
        keep(request);
        fail("Ответ не получен. Повторная проверка не создаст копию.");
      } else {
        keep(undefined);
        if ([403, 409, 410].includes(e.code)) preview(undefined);
        fail(e.message);
        void c.sync();
      }
    }
  }
  const title = "Переслать";
  if (picking)
    return (
      <MessageSelection
        items={items}
        selected={ids}
        back={() => adjust(false)}
        finish={(value) => {
          preview(undefined);
          selectIds(value);
          adjust(false);
        }}
      />
    );
  const issue =
    !retry && changed
      ? "Состав или название изменились. Выберите получателя заново."
      : error;
  const review = data?.items as Row[] | undefined;
  return (
    <div className="forwardSheet">
      <div className="forwardTop">
        {target && (
          <button
            className="icon"
            aria-label="Другой получатель"
            disabled={locked}
            onClick={() => select()}
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <h2>{target ? "Проверить и отправить" : title}</h2>
        {!target && items.length > 1 && (
          <button
            type="button"
            className="forwardMore"
            onClick={() => adjust(true)}
          >
            <ListChecks size={18} />
            {ids.length === 1 ? "Выбрать ещё" : "Выбрано · " + ids.length}
          </button>
        )}
      </div>
      {!target ? (
        <>
          <label className="search">
            <Search size={18} />
            <input
              aria-label="Получатель"
              autoFocus={window.matchMedia("(pointer:fine)").matches}
              placeholder="Чат, имя или @ник"
              type="search"
              value={search}
              onChange={(e) => {
                filter(e.target.value);
                point(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !options.length) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  select(options[index]);
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  point(
                    (index + (e.key === "ArrowUp" ? -1 : 1) + options.length) %
                      options.length,
                  );
                }
              }}
            />
          </label>
          <div ref={list} className="forwardRecipients scroll">
            {options.map((item, i) => (
              <button
                className="row"
                key={item.key}
                aria-current={i === index}
                onClick={() => select(item)}
              >
                <Recipient target={item} portrait={portrait} />
                <ChevronRight size={17} />
              </button>
            ))}
            {!options.length && <p>Нет подходящих получателей</p>}
          </div>
        </>
      ) : (
        <>
          <button
            className="row forwardTarget"
            data-person={!!target.person || undefined}
            aria-label="Изменить получателя"
            aria-description={target.title + " · " + target.detail}
            disabled={locked}
            onClick={() => select()}
          >
            <Recipient target={target} portrait={portrait} />
            <ChevronRight size={17} />
          </button>
          <div className="forwardReview scroll">
            {review?.map((m, i) => (
              <div className="forwardPreview" key={i}>
                <small>
                  {!hidden && m.forwardAuthor
                    ? c.user(m.forwardAuthor).name
                    : "Без имени"}
                  {m.options
                    ? " · Итоги без имён"
                    : m.tasks
                      ? " · Дела без имён"
                      : ""}
                </small>
                <div>{[m.filename, m.text].filter(Boolean).join(" · ")}</div>
                {m.options?.map((name: string, i: number) => (
                  <div className="forwardLine" key={i}>
                    <span>{name}</span>
                    <b>{m.counts?.[i] ?? 0}</b>
                  </div>
                ))}
                {m.tasks?.map((task: Row, i: number) => (
                  <div className="forwardLine" key={i}>
                    <span>{task.title}</span>
                    <b>{task.done ? "✓" : "○"}</b>
                  </div>
                ))}
              </div>
            ))}
            {!data && !issue && <p>Загружаем предпросмотр…</p>}
          </div>
          <div className="forwardPrefs">
            {hasAuthor && (
              <button
                type="button"
                aria-pressed={hidden}
                disabled={locked}
                onClick={() => hide(!hidden)}
              >
                <EyeOff size={16} />
                Скрыть автора{hidden && <Check size={15} />}
              </button>
            )}
            <button
              type="button"
              aria-pressed={silent}
              disabled={locked}
              onClick={() => mute(!silent)}
            >
              <BellOff size={16} />
              Без звука{silent && <Check size={15} />}
            </button>
          </div>
          <textarea
            placeholder="Добавить комментарий"
            aria-label="Комментарий к пересылке"
            disabled={locked}
            rows={2}
            value={comment}
            onChange={(e) => note(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void send();
              }
            }}
          />
          {(issue || more) && (
            <p className="forwardIssue" role="alert">
              {more ? "До 1000 символов · " + count : issue}
            </p>
          )}
          <div className="groupFooter">
            {changed && !retry ? (
              <button
                className="primary"
                onClick={() => select()}
                disabled={busy}
              >
                Выбрать заново
              </button>
            ) : !data && error && !retry ? (
              <button className="primary" onClick={() => refresh(revision + 1)}>
                Обновить предпросмотр
              </button>
            ) : (
              <button
                className="primary"
                disabled={!canSubmit || busy}
                onClick={send}
              >
                <Send size={18} />
                {busy
                  ? "Отправляем…"
                  : retry
                    ? "Проверить отправку"
                    : "Переслать"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
