import React, { useLayoutEffect, useSyncExternalStore } from "react";
import {
  CircleAlert,
  CloudOff,
  ChevronRight,
  Paperclip,
  SkipForward,
  RefreshCw,
  X,
} from "lucide-react";
import { client as c } from "./client";
import type { Transfer } from "./uploads";
import "./transfers.css";

// Only while there is unsaved media. A browser may skip beforeunload,
// especially on mobile, so navigation and pagehide still clean up normally.
export function useMediaExitWarning(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const preventLoss = (event: BeforeUnloadEvent) => {
      if (!c.me) return;
      event.preventDefault();
      event.returnValue = "1";
    };
    addEventListener("beforeunload", preventLoss);
    return () => removeEventListener("beforeunload", preventLoss);
  }, [active]);
}

export function roomTransfer(room: string) {
  const all = c.uploads.list(room);
  return all.find((item) => item.error) || all[0];
}

function batchPosition(item: Transfer) {
  return item.batch
    ? item.batch.total -
        item.batch.remaining.length +
        " из " +
        item.batch.total +
        " · "
    : "";
}

export function UploadSummary({ item }: { item: Transfer }) {
  const percent = useSyncExternalStore(item.meter.subscribe, item.meter.read);
  return (
    <>
      {batchPosition(item)}
      {item.error ? (
        <em>Ошибка загрузки</em>
      ) : (
        <span className="transferSummary">
          {!item.file
            ? "Подготовка"
            : percent === 100
              ? "Ждём ответа"
              : "Загрузка " + percent + "%"}
        </span>
      )}
      {item.data.thread ? " · Ветка" : ""} · {item.file?.name || "Голосовое"}
    </>
  );
}

export function ThreadTransfer({
  room,
  open,
}: {
  room: string;
  open: (seq: number) => void;
}) {
  const item = c.uploads.list(room).find((x) => x.data.thread && x.error);
  if (!item) return null;
  return (
    <button className="transferThread" onClick={() => open(item.data.thread)}>
      <CircleAlert size={16} aria-hidden />
      <span>Ветка · Не загружено · {item.file?.name}</span>
      <ChevronRight size={17} aria-hidden />
    </button>
  );
}

export function UploadsList() {
  const jobs = c.uploads.list();
  const { pending, busy, supported } = c.cleanup;
  if (!jobs.length && !pending) return null;
  return (
    <div className="transferList">
      {!!jobs.length && <h3>Загрузки в этой вкладке</h3>}
      {jobs.map((item) => (
        <TransferBar key={item.key} item={item} overview />
      ))}
      {!!jobs.length && (
        <p>Оставьте вкладку открытой до завершения загрузки.</p>
      )}
      {!!pending && (
        <section className="uploadCleanup" role="status">
          <h3>
            <CloudOff size={18} aria-hidden /> Отмена загрузок · {pending}
          </h3>
          <p>
            {supported
              ? "Сервер ещё не подтвердил удаление файлов. При подключении повторим запрос."
              : "Для отмены загрузок обновите приложение организатора."}
          </p>
          {supported && (
            <button disabled={busy} onClick={() => c.retryCleanup()}>
              <RefreshCw size={16} aria-hidden />
              {busy ? "Ждём ответа…" : "Повторить отмену"}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

export function TransferBar({
  item,
  overview = false,
}: {
  item: Transfer;
  overview?: boolean;
}) {
  const percent = useSyncExternalStore(item.meter.subscribe, item.meter.read);
  const name = batchPosition(item) + (item.file?.name || "Голосовое");
  const more = !!item.batch?.remaining.length;
  const cancel = more ? "Отменить оставшиеся загрузки" : "Отменить загрузку";
  const heading =
    c.title(c.chat(item.data.room)) + (item.data.thread ? " · Ветка" : "");
  return (
    <div className={"transferBar" + (item.error ? " problem" : "")}>
      <Paperclip size={19} aria-hidden />
      <div>
        {overview && <small className="transferRoom">{heading}</small>}
        <strong title={name}>{name}</strong>
        {item.error ? (
          <small role="alert">{item.error}</small>
        ) : item.file && percent === 100 ? (
          <small role="status">Ждём ответа сервера…</small>
        ) : item.file ? (
          <progress aria-label="Загрузка файла" value={percent} max={100} />
        ) : (
          <small role="status">Готовим запись…</small>
        )}
      </div>
      {!item.error && item.file && <small>{percent}%</small>}
      {item.error && (
        <button
          className="icon"
          aria-label="Повторить загрузку"
          title="Повторить загрузку"
          onClick={() => c.uploads.retry(item)}
        >
          <RefreshCw size={18} />
        </button>
      )}
      {more && item.error && (
        <button
          className="icon"
          aria-label="Пропустить файл"
          title="Пропустить файл"
          onClick={() => c.uploads.skip(item)}
        >
          <SkipForward size={17} />
        </button>
      )}
      <button
        className="icon"
        aria-label={cancel}
        title={cancel}
        onClick={() => c.uploads.cancel(item)}
      >
        <X size={19} />
      </button>
    </div>
  );
}
