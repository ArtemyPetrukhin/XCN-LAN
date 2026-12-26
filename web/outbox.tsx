import React, { useEffect, useState, useSyncExternalStore } from "react";
import {
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  Paperclip,
  PencilLine,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { client as c, Row, snapshot, subscribe } from "./client";
import "./outbox.css";

function summary(x: Row) {
  if (x.file)
    return [x.filename || "Вложение", x.text].filter(Boolean).join(" · ");
  if (x.design) return "Оформление чата";
  if (x.options) return "Опрос · " + x.text;
  if (x.tasks) return "Список дел · " + x.text;
  if (x.sticker) return x.text || "Стикер";
  return x.text;
}

function status(x: Row) {
  if (x.error) return "Не отправлено";
  return c.connected ? "Отправляется…" : "В очереди";
}

export function PendingMessage({
  item,
  open,
  overview = false,
}: {
  item: Row;
  open: () => void;
  overview?: boolean;
}) {
  const Icon = item.error ? CircleAlert : Clock3;
  const room = c.chat(item.room);
  return (
    <button
      className={"pending" + (item.error ? " rejected" : "")}
      onClick={open}
      aria-haspopup="dialog"
    >
      {overview && (
        <strong>
          {room
            ? room.kind === "saved"
              ? "Избранное"
              : c.title(room)
            : "Чат недоступен"}
          {item.thread ? " · Комментарий" : ""}
        </strong>
      )}
      <span className="outboxBody">
        {item.file && <Paperclip size={14} aria-hidden />}
        {summary(item)}
      </span>
      <span className="outboxState">
        <Icon size={14} aria-hidden />
        {status(item)}
        {c.memoryOnly && " · Только в этой вкладке"}
        {!overview && room?.kind === "saved" && (
          <span className="noteActions">Действия<ChevronRight size={14} aria-hidden /></span>
        )}
      </span>
      {item.error && <span className="outboxReason">{item.error}</span>}
    </button>
  );
}

export function PendingDetails({
  cid,
  close,
  copy,
  allowDraft,
  onDraft,
}: {
  cid: string;
  close: () => void;
  copy: (text: string) => void;
  allowDraft?: boolean;
  onDraft?: (text: string) => void;
}) {
  // A second tab may finish a send while this sheet is visible.
  useSyncExternalStore(subscribe, snapshot);
  const item = c.queue.find((x) => x.cid === cid);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    if (!item) close();
  }, [item, close]);
  if (!item) return null;
  const text = item.localText ?? item.text;
  const editable =
    item.error &&
    text &&
    (item.localText ||
      (!item.file &&
        !item.sticker &&
        !item.options &&
        !item.tasks &&
        !item.design &&
        !item.rain &&
        !item.reply &&
        !item.silent &&
        !item.collection));
  const restore = async () => {
    setBusy(true);
    if (await c.returnText(cid)) {
      onDraft?.(text);
      close();
    } else {
      setBusy(false);
      setIssue(
        "Поле уже занято или очередь изменилась. Текст можно скопировать.",
      );
    }
  };
  const waiting = !!item.error || !c.connected;
  return (
    <div className="outboxDetails">
      <h2>{status(item)}</h2>
      <div className="outboxText scroll" tabIndex={0}>
        {summary(item)}
      </div>
      <p>
        {item.error ||
          (c.connected
            ? "Ждём подтверждения от сервера."
            : "Отправим автоматически, когда появится связь.")}
      </p>
      {c.memoryOnly && (
        <p>Не закрывайте вкладку до отправки. Браузер не сохранил очередь.</p>
      )}
      {issue && <p role="alert">{issue}</p>}
      {waiting && c.chat(item.room) && (
        <button
          disabled={busy}
          className="row retryOutgoing"
          onClick={() => {
            c.retrySend(cid);
            close();
          }}
        >
          <RefreshCw size={19} />
          Повторить отправку
        </button>
      )}
      {editable && allowDraft && !issue && (
        <button disabled={busy} className="row" onClick={restore}>
          <PencilLine size={19} />
          Вернуть в черновик
        </button>
      )}
      {text && !item.sticker && (
        <button className="row" onClick={() => copy(text)}>
          <Copy size={19} />
          Копировать текст
        </button>
      )}
      {waiting && (
        <button
          className="row danger"
          disabled={busy}
          onClick={() => {
            c.discard(cid, true);
            close();
          }}
        >
          <Trash2 size={19} />
          Убрать из очереди
        </button>
      )}
    </div>
  );
}
