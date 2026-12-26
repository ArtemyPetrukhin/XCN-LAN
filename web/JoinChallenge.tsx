import { useEffect, useRef, useState } from "react";
import { Clock3 } from "lucide-react";
import { client as c, Row, say, uuid } from "./client";

const remaining = (end: number) =>
  Math.max(0, Math.ceil((end - Date.now()) / 1000));

export function JoinChallenge({
  ticket,
  personal,
  link,
  back,
}: {
  ticket: Row;
  personal: boolean;
  link: boolean;
  back: () => void;
}) {
  const { key, code, assisted, canCancel } = ticket;
  const [attempt] = useState(
    () => ticket.attempt || (uuid() + uuid()).replaceAll("-", ""),
  );
  const end = useRef(Date.now() + 1000 * (ticket.expiresIn || 180));
  const [left, tick] = useState(() => remaining(end.current));
  const [phase, show] = useState<
    "waiting" | "offline" | "stopping" | "retry" | "issued"
  >("waiting");
  const stop = useRef<() => void>(() => {});
  const onBack = useRef(back);
  onBack.current = back;
  useEffect(() => {
    let live = true,
      checking = false,
      stopping = false,
      finished = false;
    let timer: number | undefined;
    const finish = (error?: unknown) => {
      if (!live || finished) return;
      finished = true;
      onBack.current();
      if (error) say(error);
    };
    const clock = window.setInterval(() => {
      const seconds = remaining(end.current);
      tick(seconds);
      if (!seconds && !checking)
        finish(new Error("Время вышло. Запросите новый код."));
    }, 500);
    const withdraw = async () => {
      if (!canCancel) {
        finish();
        return;
      }
      try {
        const result = await c.api("cancelJoin", { key, attempt });
        if (!live || finished) return;
        if (result.issued) {
          show("issued");
          stop.current = () => {
            if (!live || finished || !stopping) return;
            stopping = false;
            show("waiting");
            stop.current = cancel;
            void poll();
          };
          return;
        }
        finish();
      } catch {
        if (live && !finished) {
          show("retry");
          stopping = false;
        }
      }
    };
    // claim may establish a session. Resolve the outstanding request before
    // withdrawing, then leave polling halted even if cancellation needs a retry.
    const cancel = () => {
      if (!live || finished || stopping) return;
      stopping = true;
      show("stopping");
      window.clearTimeout(timer);
      if (!checking) void withdraw();
    };
    stop.current = cancel;
    const poll = async () => {
      if (!live || finished || stopping) return;
      checking = true;
      try {
        const d = await c.api("claim", { key, attempt });
        if (!live) return;
        if (d.ok) {
          finished = true;
          c.connect();
          return;
        }
        if (typeof d.expiresIn === "number") {
          end.current = Math.min(end.current, Date.now() + 1000 * d.expiresIn);
          tick(remaining(end.current));
        }
        if (!stopping) show("waiting");
      } catch (e: any) {
        if (!live) return;
        // WebKit uses small DOMException codes for malformed or lost
        // response bodies. Only an actual 4xx declines the login.
        if (e.code >= 400 && e.code < 500) {
          finish(e);
          return;
        }
        if (!stopping) show("offline");
      } finally {
        checking = false;
      }
      if (stopping) {
        void withdraw();
        return;
      }
      timer = window.setTimeout(
        poll,
        ticket.durable ? (document.hidden ? 30000 : 3800) : 1300,
      );
    };
    const wake = () => {
      if (!document.hidden && !checking && !stopping) {
        clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener("visibilitychange", wake);
    timer = window.setTimeout(poll, ticket.auto || ticket.durable ? 10 : 1300);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", wake);
      window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, [key, canCancel, attempt, ticket.auto, ticket.durable]);
  return (
    <>
      {ticket.auto ? (
        <p role="status">Проверяем доступ…</p>
      ) : (
        <>
          <div className="code">{code}</div>
          <span className="joinClock" role="timer">
            <Clock3 size={15} aria-hidden />
            {ticket.durable ? "Заявка действует ещё " : "Код действует ещё "}
            {left >= 3600 ? Math.floor(left / 3600) + " ч " : ""}
            {Math.floor((left % 3600) / 60)}:
            {String(left % 60).padStart(2, "0")}
          </span>
          {ticket.durable ? (
            <p>
              {ticket.saved
                ? "Можно закрыть страницу и вернуться в этом браузере. После одобрения чат откроется автоматически."
                : "Оставьте эту страницу открытой до одобрения. Браузер не разрешил сохранить заявку."}{" "}
              Сверьте код с владельцем.
            </p>
          ) : assisted ? (
            <p>
              {c.hosted
                ? "Назовите код владельцу лично. После входа прежние сеансы и ключи будут отозваны."
                : "Лично покажите код организатору. Он введёт его на своём Mac. После входа остальные сеансы завершатся."}
            </p>
          ) : (
            <p>
              {personal
                ? "Подтвердите привязку на своём устройстве."
                : "Попросите организатора подтвердить вход."}
            </p>
          )}
          {!link && <strong>Хрен кто зайдёт без спроса.</strong>}
        </>
      )}
      {!canCancel && (
        <p className="linkHelp">
          На этом сервере заявка останется до истечения срока кода.
        </p>
      )}
      {phase === "offline" && (
        <p role="status">Нет связи. Проверим снова автоматически.</p>
      )}
      {phase === "retry" && (
        <p role="alert">
          Нет ответа от сервера. Вход приостановлен. Повторите отмену.
        </p>
      )}
      {phase === "issued" && (
        <p role="status">
          Вход уже подтверждён. Завершите подключение и при необходимости
          выйдите в настройках.
        </p>
      )}
      <button
        type="button"
        className="secondary"
        disabled={phase === "stopping"}
        onClick={() => stop.current()}
      >
        {phase === "issued"
          ? "Завершить вход"
          : phase === "stopping"
            ? "Отменяем…"
            : phase === "retry"
              ? "Повторить отмену"
              : canCancel
                ? "Отменить заявку"
                : "Назад"}
      </button>
    </>
  );
}
