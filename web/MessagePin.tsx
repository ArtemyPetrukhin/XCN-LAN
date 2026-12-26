import { List, MessageSquare, Pin } from "lucide-react";
import type { Room } from "./client";
import "./messagePin.css";

export function MessagePin({
  mark,
  open,
  list,
}: {
  mark: NonNullable<Room["messagePin"]>;
  open: () => void;
  list: () => void;
}) {
  const label = mark.thread
    ? "К закреплённому комментарию"
    : "К закреплённому сообщению";
  const text =
    mark.preview.replace(/\s+/g, " ").trim() ||
    (mark.thread ? "Комментарий" : "Сообщение");
  return (
    <div className="threadInbox messagePin">
      <button
        className="inboxFirst"
        onClick={open}
        aria-label={label}
        aria-description={text}
        title={text}
      >
        <Pin size={15} />
        <strong>Закреплено</strong>
        {!!mark.thread && <MessageSquare size={13} />}
        <span>{text}</span>
      </button>
      <button
        className="pinList"
        onClick={list}
        aria-label="Все закреплённые сообщения"
        title="Все закреплённые сообщения"
      >
        <span className="inboxCount">{mark.count}</span>
        <List size={17} />
      </button>
    </div>
  );
}
