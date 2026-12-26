import React from "react";
import { Copy, FileText, Undo2 } from "lucide-react";
import "./messageLength.css";

const number = new Intl.NumberFormat("ru-RU");
export function MessageLength({
  count,
  limit,
  editing,
  copy,
  send,
  undo,
}: {
  count: number;
  limit: number;
  editing: boolean;
  copy: () => void;
  send: () => void;
  undo?: () => void;
}) {
  const over = count > limit;
  const visible = count >= limit - Math.min(1000, Math.round(limit / 6));
  if (!visible && !undo) return null;
  return (
    <div
      id="composer-length"
      className={"messageLength" + (over ? " over" : "")}
    >
      {undo && (
        <button
          className="undoPaste"
          onClick={undo}
          title="Отменить вставку"
          aria-label="Отменить вставку"
        >
          <Undo2 size={17} aria-hidden />
        </button>
      )}
      <div>
        <span>
          {number.format(count)} / {number.format(limit)}
        </span>
        {over && (
          <small role="status">
            {editing ? "Сократите текст" : "Текст длиннее лимита"}
          </small>
        )}
      </div>
      {over &&
        (editing ? (
          <button onClick={copy}>
            <Copy size={16} aria-hidden />
            Скопировать
          </button>
        ) : (
          <button onClick={send} title="Отправить весь текст файлом">
            <FileText size={16} aria-hidden />
            Отправить .txt
          </button>
        ))}
    </div>
  );
}
