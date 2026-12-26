import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, MessagesSquare, X } from "lucide-react";
import { client as c, type Msg, say } from "./client";
import type { JumpTarget } from "./MessageJump";
import "./messageLinks.css";

const messagePath =
  /^#m\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/([1-9]\d{0,15})$/i;
export function addressFor(item: Msg) {
  if (
    !c.messageLinkAPI ||
    !c.aroundAPI ||
    item.room === c.me ||
    !c.chat(item.room) ||
    item.deleted ||
    !Number.isSafeInteger(item.seq) ||
    item.seq <= 0
  )
    return "";
  return location.origin + "/#m/" + c.node + "/" + item.seq;
}
export function localAddress(text: string) {
  if (!/^https?:\/\//i.test(text) || !text.includes("#m/")) return false;
  try {
    const url = new URL(text);
    return (
      url.origin === location.origin &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      url.hash.startsWith("#m/")
    );
  } catch {
    return false;
  }
}

export function messageReference(text?: string) {
  if (!text || text.length > 250 || !text.includes("#m/")) return false;
  const value = text.trim();
  if (/\s/.test(value) || !localAddress(value)) return false;
  const parts = new URL(value).hash.match(messagePath);
  return !!parts && Number.isSafeInteger(Number(parts[2]));
}

type Navigate = (room: string, target: JumpTarget) => void;
type Notice = { url: string; text: string; retry: boolean; waiting?: boolean };

export function useMessageLinks(
  navigate: Navigate,
  screen: string,
  blocked: boolean,
) {
  const [notice, display] = useState<Notice>();
  const request = useRef<AbortController | null>(null);
  const cancel = () => {
    request.current?.abort();
    request.current = null;
    display(undefined);
  };
  // A late response must never move the user out of a new conversation.
  useLayoutEffect(() => {
    cancel();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [c.device, c.node, screen, blocked]);

  const open = async (url: string) => {
    cancel();
    if (!localAddress(url)) return;
    const parts = new URL(url).hash.match(messagePath);
    const seq = Number(parts?.[2]);
    if (!parts || !Number.isSafeInteger(seq))
      return say("Проверьте ссылку на сообщение");
    if (parts[1] !== c.node)
      return say("Это ссылка на другое пространство ХСН");
    if (!c.messageLinkAPI)
      return say(
        "Обновите ХСН на Mac организатора, чтобы открывать ссылки на сообщения",
      );
    if (!c.connected || blocked) {
      display({
        url,
        text: blocked ? "Сначала закройте открытое окно" : "Нет связи",
        retry: true,
      });
      return;
    }
    const controller = new AbortController();
    const device = c.device;
    request.current = controller;
    const current = () =>
      request.current === controller &&
      device === c.device &&
      !c.sessionChanged;
    const timer = setTimeout(() => {
      if (current())
        display({ url, text: "Ищем сообщение…", retry: false, waiting: true });
    }, 500);
    try {
      const result = await c.api("locate", { seq }, controller.signal);
      if (!current()) return;
      if (!c.chat(result.room)) {
        void c.sync();
        display({ url, text: "Обновляем список чатов", retry: true });
        return;
      }
      if (result.seq !== seq || result.room === c.me) throw Error();
      display(undefined);
      navigate(result.room, { seq, thread: result.thread, via: "link" });
    } catch (error: any) {
      if (!current()) return;
      const retry = !error.code || error.code >= 500;
      display({
        url,
        text: retry ? "Не удалось открыть сообщение" : error.message,
        retry,
      });
    } finally {
      clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  };

  // Defer a cold start until the normal login and room sync complete. Do not
  // expose the fragment in an HTTP request or attach it to history entries.
  useEffect(() => {
    const consume = () => {
      if (!c.me || !c.connected || blocked || !location.hash.startsWith("#m/"))
        return;
      const url = location.href;
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
      void open(url);
    };
    consume();
    addEventListener("hashchange", consume);
    return () => removeEventListener("hashchange", consume);
  }, [c.me, c.connected, c.node, blocked, screen]);

  const banner = notice && (
    <div className="notice messageLinkNotice">
      <span role="status">{notice.text}</span>
      {notice.retry && (
        <button type="button" onClick={() => void open(notice.url)}>
          Повторить
        </button>
      )}
      <button
        type="button"
        className="dismissLink"
        aria-label={
          notice.waiting ? "Отменить переход" : "Закрыть сообщение о ссылке"
        }
        onClick={cancel}
      >
        <X size={16} />
      </button>
    </div>
  );
  return { open, banner };
}

export function MessageReference({
  url,
  follow,
}: {
  url: string;
  follow: (url: string) => void;
}) {
  return (
    <a
      className="messageReference"
      href={url}
      title={url}
      aria-label="Перейти к сообщению"
      onClick={(e) => selectMessage(e, url, follow)}
    >
      <MessagesSquare size={21} />
      <span>
        <strong>К сообщению</strong>
        <small>Для участников чата</small>
      </span>
      <ArrowUpRight size={16} />
    </a>
  );
}
export function selectMessage(
  e: React.MouseEvent,
  url: string,
  follow: (url: string) => void,
) {
  e.stopPropagation();
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
    return;
  e.preventDefault();
  follow(url);
}
