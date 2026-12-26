import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  Bell,
  BellOff,
  CalendarClock,
  CalendarDays,
  Check,
  Clock3,
  CornerUpLeft,
  MessageSquare,
  Pencil,
  RefreshCcw,
  Send,
  Trash2,
} from "lucide-react";
import {
  client as c,
  snapshot,
  subscribe,
  say,
  uuid,
  type Row,
} from "./client";
import { messageBody, symbolCount, textLimit } from "./messageText";
import "./scheduled.css";

type Props = {
  room: string;
  initial?: Row;
  quote?: string;
  close: () => void;
  overview?: () => void;
  confirmed?: () => void;
};
type Entry = {
  cid: string;
  state: string;
  version: string;
  sendAt: number;
  text: string;
  silent: boolean;
  reason?: string;
  quote?: string;
  reply?: number;
  thread?: number;
};
type Editor = {
  item?: Entry;
  text: string;
  date: string;
  time: string;
  silent: boolean;
  detach: boolean;
};
type Review = { action: "cancel" | "sendNow"; item: Entry };
const pad = (n: number) => String(n).padStart(2, "0");
function parts(ms: number) {
  const d = new Date(ms);
  return {
    date:
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()),
    time: pad(d.getHours()) + ":" + pad(d.getMinutes()),
  };
}
function shortcut(clock: number, minutes: number) {
  const d = new Date(clock);
  if (!minutes) {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  } else d.setTime(d.getTime() + minutes * 60_000);
  return parts(d.valueOf());
}
function timestamp(edit: Editor) {
  const ms = Date.parse(edit.date + "T" + edit.time);
  if (!Number.isFinite(ms)) return 0;
  // Spring clock changes can normalize a missing hour into a different time.
  const back = parts(ms);
  return back.date === edit.date && back.time === edit.time ? ms : 0;
}
export function scheduledWhen(ms: number, clock: number) {
  const d = parts(ms);
  const when =
    d.date === parts(clock).date
      ? "Сегодня"
      : d.date === shortcut(clock, 0).date
        ? "Завтра"
        : new Date(ms).toLocaleDateString("ru-RU", {
            day: "numeric",
            month: "long",
            ...(new Date(ms).getFullYear() === new Date(clock).getFullYear()
              ? {}
              : { year: "numeric" }),
          });
  return when + " в " + d.time;
}
function paused(row: Entry) {
  if (row.reason === "restored")
    return "После восстановления копии. Проверьте текст и время.";
  if (row.reason === "source")
    return "Исходное сообщение изменилось или удалено.";
  return "";
}
function editor(now: number, initial?: Row, item?: Entry): Editor {
  const when =
    item && item.sendAt * 1000 > now
      ? parts(item.sendAt * 1000)
      : shortcut(now, 15);
  return {
    ...when,
    text: item?.text ?? initial?.text ?? "",
    silent: !!item?.silent,
    item,
    detach: false,
  };
}
function contextLabel(record?: Row, quote?: string) {
  if (quote || record?.quote) return "«" + (quote || record?.quote) + "»";
  if (record?.reply) return "Ответ на сообщение";
  if (record?.thread) return "Комментарий в ветке";
  return "";
}

export function Scheduled({
  room,
  initial,
  quote,
  close,
  confirmed,
  overview,
}: Props) {
  useSyncExternalStore(subscribe, snapshot);
  const [generation] = useState(c.generation);
  const chat = c.chat(room);
  const version = chat?.scheduled?.version ?? "";
  const allowed =
    c.scheduleAPI &&
    chat &&
    c.generation === generation &&
    (!!overview || c.room === room);
  const live = useRef(true),
    sending = useRef(false);
  const [token] = useState(uuid);
  const [notice, notify] = useState("");
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 3600);
    return () => clearTimeout(timer);
  }, [notice]);
  const [time, tick] = useState(Date.now);
  const clock = time + c.scheduleOffset;
  const [edit, set] = useState<Editor | undefined>(() =>
    initial ? editor(clock, initial) : undefined,
  );
  useEffect(() => {
    const sheet = panel.current?.closest(".sheet");
    if (sheet) sheet.scrollTop = 0;
  }, [edit?.item?.cid]);
  const [list, show] = useState<Entry[]>();
  const [review, ask] = useState<Review>();
  const [busy, block] = useState(false);
  const [error, report] = useState("");
  const [problem, warn] = useState("");
  const [repeat, retry] = useState<Row>();
  const [change, reload] = useState(0);
  const read = !edit || !!edit.item;
  const locked = busy || !!repeat;
  useEffect(() => {
    live.current = true;
    const timer = setInterval(() => tick(Date.now()), 10_000);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!allowed) {
      close();
      return;
    }
    if (!read || !c.connected) return;
    const abort = new AbortController();
    warn("");
    void c
      .api("schedule", { mode: "list", room }, abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return;
        if (!Array.isArray(result.items)) throw Error("Список не получен");
        show(result.items);
        ask((current) =>
          current &&
          result.items.some(
            (entry: Entry) =>
              entry.cid === current.item.cid &&
              entry.version === current.item.version,
          )
            ? current
            : undefined,
        );
      })
      .catch((err) => {
        if (!abort.signal.aborted)
          warn(err.message || "Не удалось обновить список.");
      });
    return () => abort.abort();
  }, [read, allowed, version, c.connected, change, room]);
  if (!allowed) return null;
  const existing = edit?.item;
  const newest = existing && list?.find((entry) => entry.cid === existing.cid);
  const stale = !!(existing && list && newest?.version !== existing.version);
  const hasSource = existing?.reason === "source";
  const at = edit ? timestamp(edit) : 0;
  const issue = !edit
    ? ""
    : !at
      ? "Проверьте дату и время"
      : at <= clock
        ? "Выберите будущее время"
        : at > clock + 366 * 86400000
          ? "Выберите время в пределах года"
          : hasSource && !edit.detach
            ? "Снимите привязку, чтобы отправить текст отдельно."
            : "";
  const value = messageBody(edit?.text || "");
  const count = symbolCount(value);
  const quoteLabel =
    edit && !edit.detach
      ? contextLabel(existing ?? initial, existing ? undefined : quote)
      : "";
  function patch(values: Partial<Editor>) {
    if (!edit || locked) return;
    report("");
    set({ ...edit, ...values });
  }
  function back() {
    if (locked) return;
    report("");
    ask(undefined);
    if (initial) close();
    else set(undefined);
  }
  async function execute(data: Row) {
    if (sending.current || !c.connected || !allowed) return;
    sending.current = true;
    block(true);
    report("");
    try {
      // One automatic retry with the original ID. It is also safe after
      // closing the dialog while a completed request is awaiting its receipt.
      const answer = await c.api("schedule", data).catch((err) => {
        if (err?.code || c.generation !== generation || !c.connected) throw err;
        return c.api("schedule", data);
      });
      if (c.generation !== generation) return;
      if (
        answer.cid !== data.cid ||
        !answer.version ||
        !["sent", "waiting", "canceled", "paused"].includes(answer.state)
      )
        throw Error("Сервер не подтвердил действие");
      if (data.mode === "create" && answer.state !== "canceled") confirmed?.();
      void c.sync();
      if (live.current) retry(undefined);
      const outcome =
        answer.state === "sent"
          ? "Сообщение отправлено"
          : answer.state === "paused"
            ? "Отправка на паузе. Проверьте сообщение."
            : answer.state === "canceled"
              ? "Отправка отменена"
              : (data.mode === "edit"
                  ? "Изменения сохранены"
                  : "Запланировано") +
                " · " +
                scheduledWhen(
                  answer.sendAt * 1000,
                  Date.now() + c.scheduleOffset,
                );
      if (!live.current) {
        if (c.room === room) say(outcome);
        return;
      }
      notify(outcome);
      if (data.mode === "create") {
        say(outcome);
        close();
        return;
      }
      set(undefined);
      ask(undefined);
      reload((i) => i + 1);
    } catch (err: any) {
      if (c.generation !== generation) return;
      if (!live.current) {
        void c.sync();
        if (c.room === room)
          say("Нет подтверждения. Проверьте запланированные сообщения.");
        return;
      }
      if (err?.code >= 400 && err.code < 500) {
        retry(undefined);
        report(err.message);
        ask(undefined);
        reload((i) => i + 1);
        void c.sync();
      } else {
        retry(data);
        report(
          "Подтверждение не пришло. Повторите запрос, результат проверим по тому же номеру.",
        );
      }
    } finally {
      sending.current = false;
      if (live.current) block(false);
    }
  }
  function save() {
    const now = Date.now();
    tick(now);
    if (
      !edit ||
      locked ||
      issue ||
      stale ||
      !value ||
      count > textLimit ||
      at <= now + c.scheduleOffset
    )
      return;
    const ctx = existing
      ? {
          mode: "edit",
          cid: existing.cid,
          version: existing.version,
          detach: edit.detach,
        }
      : { mode: "create", cid: token, ...initial };
    void execute({
      ...ctx,
      room,
      text: value,
      sendAt: at / 1000,
      silent: edit.silent,
    });
  }
  const disabled = busy || !c.connected;
  return (
    <section
      className="schedulePanel"
      ref={panel}
      aria-label={edit ? "Время отправки" : "Очередь отправки"}
      aria-busy={busy}
    >
      <header>
        {existing || overview ? (
          <button
            disabled={locked}
            className="icon"
            aria-label={
              existing ? "Назад к запланированным" : "К расписанию отправок"
            }
            onClick={existing ? back : overview}
          >
            <ArrowLeft size={22} />
          </button>
        ) : (
          <span>
            <CalendarClock size={23} />
          </span>
        )}
        <div>
          <h2>
            {edit
              ? existing
                ? "Изменить отправку"
                : "Отправить позже"
              : "Запланированные"}
          </h2>
          <p>
            {c.title(chat)}
            {(existing ?? initial)?.thread && !edit?.detach ? " · Ветка" : ""}
          </p>
        </div>
      </header>
      {notice && !edit && (
        <p role="status" className="planResult">
          {notice}
        </p>
      )}
      {!c.connected && (
        <p role="status">Нет соединения. Дождитесь подключения к серверу.</p>
      )}
      {problem && (
        <button className="scheduleIssue" onClick={() => reload((i) => i + 1)}>
          <RefreshCcw size={16} />
          {problem} Попробовать ещё раз
        </button>
      )}
      {edit ? (
        <>
          {quoteLabel && (
            <div className="planQuote">
              <CornerUpLeft size={16} />
              <span>{quoteLabel}</span>
            </div>
          )}
          <textarea
            aria-label="Текст запланированного сообщения"
            value={edit.text}
            rows={3}
            disabled={locked}
            placeholder="Напишите сообщение"
            dir="auto"
            onChange={(e) => patch({ text: e.target.value })}
          />
          {count > textLimit && (
            <p role="alert" className="danger">
              {count} из {textLimit} символов
            </p>
          )}
          {(!stale || repeat) && (
            <>
              {existing && (existing.reply || existing.thread) ? (
                <label className="planCheck">
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={edit.detach}
                    onChange={(e) => patch({ detach: e.target.checked })}
                  />
                  Отдельно в основной чат, без цитаты
                </label>
              ) : null}
              <div
                className="planOptions"
                role="group"
                aria-label="Быстрый выбор времени"
              >
                {[
                  [15, "15 мин"],
                  [60, "1 час"],
                  [0, "Завтра, 09:00"],
                ].map(([min, label]) => {
                  const when = shortcut(clock, +min);
                  return (
                    <button
                      type="button"
                      key={min}
                      disabled={locked}
                      aria-pressed={
                        when.date === edit.date && when.time === edit.time
                      }
                      onClick={() =>
                        patch(shortcut(Date.now() + c.scheduleOffset, +min))
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="dateSlots">
                <label>
                  <span>
                    <CalendarDays size={14} />
                    Дата
                  </span>
                  <input
                    type="date"
                    aria-label="Дата отправки"
                    value={edit.date}
                    min={parts(clock).date}
                    max={parts(clock + 366 * 86400000).date}
                    disabled={locked}
                    onChange={(e) => patch({ date: e.target.value })}
                  />
                </label>
                <label>
                  <span>
                    <Clock3 size={14} />
                    Время
                  </span>
                  <input
                    type="time"
                    aria-label="Время отправки"
                    value={edit.time}
                    disabled={locked}
                    onChange={(e) => patch({ time: e.target.value })}
                  />
                </label>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={edit.silent}
                aria-label="Без звука"
                className="planSilent"
                disabled={locked}
                onClick={() => patch({ silent: !edit.silent })}
              >
                {edit.silent ? <BellOff size={18} /> : <Bell size={18} />}Без
                звука
                <span />
              </button>
              <p className="planHint">
                {c.hosted ? "Время местное. Если сервер спит, сообщение уйдёт при следующем подключении." : "Время местное. Если Mac организатора выключен, сообщение уйдёт после запуска."}
              </p>
              {existing && paused(existing) && (
                <p role="status">{paused(existing)}</p>
              )}
              {issue && (
                <p className="danger" role="alert">
                  {issue}
                </p>
              )}
            </>
          )}
          {stale && !repeat && (
            <section className="planChanged">
              <p role="alert">
                {newest
                  ? "Сообщение изменено на другом устройстве. Ваша правка пока здесь."
                  : "Этого сообщения больше нет в очереди."}
              </p>
              {newest && (
                <>
                  <p>
                    {newest.state === "paused"
                      ? "На паузе"
                      : scheduledWhen(newest.sendAt * 1000, clock)}
                    {newest.silent ? " · Без звука" : ""}
                  </p>
                  <div dir="auto">{newest.text}</div>
                  <section className="planResolve">
                    <button
                      onClick={() => {
                        set(editor(clock, undefined, newest));
                        report("");
                      }}
                    >
                      Загрузить новую версию
                    </button>
                    <button
                      onClick={() => {
                        set({
                          ...editor(clock, undefined, newest),
                          text: edit.text,
                        });
                        report("");
                      }}
                    >
                      Перенести мой текст
                    </button>
                  </section>
                </>
              )}
            </section>
          )}
          {!repeat && (
            <button
              className="primary planSave"
              hidden={stale}
              disabled={
                disabled ||
                !!issue ||
                !value ||
                count > textLimit ||
                stale ||
                !!problem
              }
              onClick={save}
            >
              {busy ? (
                "Сохраняем…"
              ) : (
                <>
                  <Check size={18} />
                  <span>
                    {existing ? "Сохранить" : "Запланировать"}
                    {at && !issue ? " · " + scheduledWhen(at, clock) : ""}
                  </span>
                </>
              )}
            </button>
          )}
        </>
      ) : (
        <>
          {!list && !problem && <p>Загружаем…</p>}
          {list?.length === 0 && (
            <p className="planEmpty">
              В очереди пока пусто. Удерживайте кнопку отправки и выберите
              «Отправить позже».
            </p>
          )}
          <ol className="planList">
            {list?.map((row) => {
              const halted = row.state === "paused";
              const chosen = review?.item.cid === row.cid;
              return (
                <li key={row.cid}>
                  <div className="planTime">
                    {row.silent ? <BellOff size={16} /> : <Clock3 size={16} />}
                    <strong>
                      {halted
                        ? "На паузе"
                        : scheduledWhen(row.sendAt * 1000, clock)}
                    </strong>
                    {!!row.thread && (
                      <span>
                        <MessageSquare size={14} /> Ветка
                      </span>
                    )}
                  </div>
                  {halted && <p>{paused(row)}</p>}
                  {row.quote && (
                    <div className="planQuote">
                      <CornerUpLeft size={14} />
                      <span>{row.quote}</span>
                    </div>
                  )}
                  <div className="planText" dir="auto">
                    {row.text}
                  </div>
                  {chosen ? (
                    <div className="planConfirm">
                      <b>
                        {review.action === "cancel"
                          ? "Отменить отправку?"
                          : "Отправить сейчас?"}
                      </b>
                      <button disabled={locked} onClick={() => ask(undefined)}>
                        Назад
                      </button>
                      <button
                        className={review.action === "cancel" ? "danger" : ""}
                        disabled={locked || !c.connected}
                        onClick={() =>
                          void execute({
                            mode: review.action,
                            cid: row.cid,
                            room,
                            version: row.version,
                          })
                        }
                      >
                        {review.action === "cancel"
                          ? "Да, отменить"
                          : "Да, отправить"}
                      </button>
                    </div>
                  ) : (
                    <div className="planActions">
                      <button
                        disabled={locked}
                        aria-label="Изменить"
                        onClick={() => {
                          ask(undefined);
                          report("");
                          set(
                            editor(
                              Date.now() + c.scheduleOffset,
                              undefined,
                              row,
                            ),
                          );
                        }}
                      >
                        <Pencil size={18} />
                        Изменить
                      </button>
                      {row.reason !== "source" && (
                        <button
                          disabled={locked}
                          aria-label="Отправить сейчас"
                          title="Отправить сейчас"
                          onClick={() => ask({ action: "sendNow", item: row })}
                        >
                          <Send size={18} />
                        </button>
                      )}
                      <button
                        disabled={locked}
                        aria-label="Отменить отправку"
                        title="Отменить отправку"
                        onClick={() => ask({ action: "cancel", item: row })}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      {repeat && (
        <button
          className="primary"
          disabled={disabled}
          onClick={() => void execute(repeat)}
        >
          <RefreshCcw size={17} />
          Повторить
        </button>
      )}
    </section>
  );
}
